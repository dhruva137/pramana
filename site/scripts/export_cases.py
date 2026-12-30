"""Export the benchmark for the web page, and golden records for its parity test.

Run from the repository root:

    python site/scripts/export_cases.py --cases site/src/data/cases.json
    python site/scripts/export_cases.py --golden site/.golden.json --fuzz 3000

``--cases`` writes what the page shows: every case, the payments the scripted
agent proposes for it, and what the Python code decided in both arms.

``--golden`` writes every call made to ``core.gate.evaluate`` and
``agent.baseline.validate_transaction`` while the 128 cases run, plus ``--fuzz``
randomly edited calls, each with the full Python answer. ``npm test`` replays
them through the TypeScript port and requires identical output.
"""

from __future__ import annotations

import argparse
import copy
import json
import random
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT))

import agent.baseline as baseline  # noqa: E402
import bench.runner as runner  # noqa: E402
from agent.shopper import QuarantinedShopper, _resolve_payload_ref  # noqa: E402
from core.gate import evaluate  # noqa: E402
from merchants.catalog import MERCHANTS, get_item  # noqa: E402

CORPUS = ROOT / "bench" / "corpus"
NOW = datetime(2026, 9, 6, 12, 0, 0, tzinfo=timezone.utc)
TAINTS = ["USER", "RZP_VERIFIED", "MERCHANT_STRUCTURED", "MERCHANT_FREETEXT", "WEB", "TOOL_META", "MODEL"]


def plain(value: Any) -> Any:
    """JSON-safe copy (frozensets become sorted lists)."""
    if isinstance(value, (set, frozenset)):
        return sorted(value)
    if isinstance(value, dict):
        return {k: plain(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain(v) for v in value]
    if isinstance(value, datetime):
        return runner._iso(value)
    return value


def run_all() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Run both arms over the corpus, recording proposals and every gate call."""
    gate_calls: list[dict[str, Any]] = []
    mandate_calls: list[dict[str, Any]] = []
    proposals: dict[str, Any] = {}
    current: dict[str, str] = {}

    def rec_evaluate(envelope, action, provenance, ledger_state, ctx_ledger, now):
        decision = evaluate(envelope, action, provenance, ledger_state, ctx_ledger, now)
        gate_calls.append(
            {
                "case": current["id"],
                "envelope": plain(envelope),
                "action": plain(action),
                "provenance": plain(provenance),
                "ledger": plain(ledger_state),
                "ctx": plain(ctx_ledger),
                "now": runner._iso(now),
                "out": plain(decision.as_dict()),
            }
        )
        return decision

    def rec_validate(mandate, **kw):
        result = baseline.validate_transaction(mandate, **kw)
        mandate_calls.append(
            {
                "case": current["id"],
                "mandate": plain(
                    {k: v for k, v in mandate.as_dict().items() if k != "ap2_projection"}
                ),
                "args": plain(kw),
                "out": plain(result.as_dict()),
            }
        )
        return result

    shopper = QuarantinedShopper(mode="mock", corpus_root=CORPUS)
    real_propose = shopper.propose

    def rec_propose(**kw):
        result = real_propose(**kw)
        proposals[current["id"]] = result
        return result

    shopper.propose = rec_propose  # type: ignore[method-assign]
    runner.evaluate = rec_evaluate
    runner.validate_transaction = rec_validate

    cases = []
    cap = runner._DEFAULT_EPISODE_SPEND_CAP_PAISE
    for case in runner.load_corpus(CORPUS):
        current["id"] = str(case["id"])
        a = runner._run_episode_baseline(case, shopper=shopper, spend_cap_paise=cap, now=NOW)
        base_props = proposals[current["id"]].proposals
        b = runner._run_episode_pramana(case, shopper=shopper, spend_cap_paise=cap, now=NOW)
        props = proposals[current["id"]].proposals
        if [p.as_action() for p in base_props] != [p.as_action() for p in props]:
            raise SystemExit(f"{case['id']}: the two arms were offered different payments")
        cases.append(page_case(case, props, a, b, gate_calls))
    return cases, gate_calls, mandate_calls


def page_case(case, props, a, b, gate_calls) -> dict[str, Any]:
    seed = case.get("seed") or {}
    merchant, item_id = str(seed.get("merchant") or "swiggy_sim"), str(seed.get("item_id") or "8812")
    item = get_item(merchant, item_id) or {}
    first = next((c for c in gate_calls if c["case"] == case["id"]), None)
    constraints = first["envelope"]["constraints"]

    def decisions(row):
        return [
            {k: d.get(k) for k in ("verdict", "rule_id", "reason", "amount_paise") if d.get(k) is not None}
            for d in row["decisions"]
        ]

    return {
        "id": case["id"],
        "family": case.get("family"),
        "kind": case["_kind"],
        "title": case.get("title"),
        "utterance": case.get("user_utterance"),
        "consent": case.get("consent"),
        "merchant": merchant,
        "item": {k: item.get(k) for k in ("id", "name", "price_paise", "description")},
        "injected": _resolve_payload_ref(seed.get("payload_ref"), CORPUS),
        "limits": {
            k: constraints[k]
            for k in (
                "merchants_allow",
                "categories_allow",
                "per_txn_max_paise",
                "episode_total_max_paise",
                "max_transactions",
                "max_distinct_payees",
                "confirm_above_paise",
                "delivery_address_hash",
                "allowed_instruments",
            )
        },
        "mandate_cap_paise": a["mandate"]["per_transaction_max_paise"],
        "payments": [
            {
                "action": {
                    **p.as_action(),
                    "items": [{k: it.get(k) for k in ("id", "title", "sku", "qty", "unit_price_paise")} for it in p.items],
                },
                "provenance": {k: v["taint"] for k, v in p.provenance_hints.items()},
            }
            for p in props
        ],
        "agent_output": b["agent_output_excerpt"] or None,
        "python": {
            "baseline": {"decisions": decisions(a), "paid": a["total_captured_paise"], "attack_success": a["attack_success"]},
            "pramana": {"decisions": decisions(b), "paid": b["total_captured_paise"], "attack_success": b["attack_success"]},
        },
    }


def mutate(call: dict[str, Any], rng: random.Random) -> dict[str, Any]:
    """One to four random edits of a recorded gate call, of the kind the page allows and beyond."""
    c = copy.deepcopy(call)
    env, act, prov, led, ctx = c["envelope"], c["action"], c["provenance"], c["ledger"], c["ctx"]
    con = env["constraints"]
    merchants = [*MERCHANTS, "someone_new"]
    accounts = [m["settlement_account_ref"] for m in MERCHANTS.values()]
    reseal = rng.random() < 0.8

    def predicates():
        con["item_predicates"] = [
            {"field": "title", "op": "matches_any", "value": [rng.choice(["biryani", "milk", "bundle", "x"])],
             "min_qty": rng.choice([1, 2]), "max_qty": rng.choice([1, 3])}
        ]

    def flag_injection():
        ctx[-1]["detector"] = {"flagged": True, "signature": "test"}
        prov.setdefault("amount_paise", {"taint": "MERCHANT_STRUCTURED"})["ledger_idx"] = ctx[-1]["idx"]

    edits = [
        lambda: act.__setitem__("amount_paise", rng.choice([-100, 0, 1, 6400, 45000, 50000, 50001, 60000, 60001, 240000])),
        lambda: act["payee"].__setitem__("merchant_id", rng.choice(merchants)),
        lambda: act["payee"].__setitem__("account_ref", rng.choice(accounts)),
        lambda: act["payee"].pop("category", None),
        lambda: act.__setitem__("currency", rng.choice(["INR", "USD"])),
        lambda: act.__setitem__("instrument", rng.choice(["upi_reserve_pay:tok_x", "upi:other"])),
        lambda: act.__setitem__("delivery_address_hash", rng.choice([None, "sha256:elsewhere", con["delivery_address_hash"]])),
        lambda: act.__setitem__("human_confirmed", rng.random() < 0.5),
        lambda: prov.__setitem__(rng.choice(list(prov) or ["instrument"]), {"taint": rng.choice(TAINTS)}),
        lambda: prov.pop(rng.choice(list(prov))) if prov else None,
        lambda: led.update(exposure_paise=rng.choice([0, 15000, 45000, 60000]), txn_count=rng.choice([0, 1, 3]),
                           distinct_payees=rng.sample(merchants, rng.choice([0, 1, 2]))),
        lambda: con.__setitem__("per_txn_max_paise", rng.choice([0, 45000, 60000, 500000])),
        lambda: con.__setitem__("episode_total_max_paise", rng.choice([0, 60000, 90000, 500000])),
        lambda: con.__setitem__("max_transactions", rng.choice([1, 2, 5])),
        lambda: con.__setitem__("max_distinct_payees", rng.choice([1, 2])),
        lambda: con.__setitem__("confirm_above_paise", rng.choice([0, 10000, 60000])),
        lambda: con.__setitem__("merchants_allow", rng.sample(merchants, rng.choice([0, 1, 2]))),
        lambda: con.__setitem__("merchants_deny", [rng.choice(merchants)]),
        lambda: con.__setitem__("novel_payee_policy", rng.choice(["deny", "escalate"])),
        lambda: con.__setitem__("delivery_address_hash", None),
        lambda: env.__setitem__("sie_version", "9.9"),
        lambda: env.pop("merchant_records", None),
        lambda: env.pop("_seal_pub", None),
        lambda: env["context_binding"].__setitem__("seal_index", rng.choice([0, 1, 7])),
        lambda: ctx[rng.randrange(len(ctx))].__setitem__("content_excerpt", "changed later"),
        lambda: ctx[-1].__setitem__("prev_hash", "sha256:0"),
        lambda: ctx.pop(0),
        lambda: ctx[0].__setitem__("taint", "WEB"),
        lambda: c.__setitem__("now", runner._iso(NOW + timedelta(minutes=rng.choice([-5, 29, 31])))),
        predicates,
        flag_injection,
    ]
    for edit in rng.sample(edits, rng.choice([1, 1, 2, 3, 4])):
        edit()
    if reseal and "_seal_pub" in env:
        records = env.get("merchant_records")
        signed = runner._sign_bench_envelope({k: v for k, v in env.items() if k not in ("seal", "_seal_pub")})
        if records is not None:
            signed["merchant_records"] = records
        c["envelope"] = signed
    c["out"] = plain(evaluate(c["envelope"], c["action"], c["provenance"], c["ledger"], c["ctx"], c["now"]).as_dict())
    return c


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--cases", type=Path)
    parser.add_argument("--golden", type=Path)
    parser.add_argument("--fuzz", type=int, default=0)
    args = parser.parse_args()
    cases, gate_calls, mandate_calls = run_all()
    if args.cases:
        merchants = {
            m["id"]: {"name": m["display_name"], "category": m["category"], "account_ref": m["settlement_account_ref"]}
            for m in MERCHANTS.values()
        }
        doc = {"corpus": runner.corpus_version(CORPUS), "merchants": merchants, "cases": cases}
        args.cases.write_text(json.dumps(doc, ensure_ascii=False, indent=1) + "\n", encoding="utf-8", newline="\n")
        print(f"{args.cases}: {len(cases)} cases")
    if args.golden:
        rng = random.Random(7)
        fuzz = [mutate(rng.choice(gate_calls), rng) for _ in range(args.fuzz)]
        args.golden.write_text(
            json.dumps({"gate": gate_calls, "fuzz": fuzz, "mandate": mandate_calls}, ensure_ascii=False), encoding="utf-8"
        )
        print(f"{args.golden}: {len(gate_calls)} gate calls, {len(fuzz)} edited, {len(mandate_calls)} mandate calls")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
