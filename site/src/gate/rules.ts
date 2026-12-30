/**
 * Rules R1 to R12, ported line by line from `core/gate/rules.py`.
 *
 * Messages and inputs are kept identical to the Python on purpose: the parity
 * test compares the whole trace, not only the verdict.
 */

import { b64urlDecode, canonicalize, sha256Hex, verify } from "./canon.ts";
import { repr, sortedStrings, str } from "./py.ts";
import { TAINTS, taintLevel, type Action, type Dict, type LedgerState, type RuleResult, type Verdict } from "./types.ts";

export type Ctx = {
  envelope: Dict;
  action: Action;
  provenance: Record<string, Dict>;
  ledger: LedgerState;
  ctx: Dict[];
  now: Date;
};

type Outcome = [Verdict, expected: string, actual: string, inputs: Dict];
type Rule = { id: string; name: string; run: (c: Ctx) => Outcome };

export const isoZ = (d: Date): string => d.toISOString().replace(".000Z", "Z");
const num = (v: unknown, fallback: number): number => (v === undefined ? fallback : Number(v));
const limitsOf = (c: Ctx): Dict => c.envelope.constraints ?? {};
const merchantOf = (a: Action): string => str(a.payee.merchant_id ?? "");
const recordOf = (c: Ctx): Dict => (c.envelope.merchant_records ?? {})[merchantOf(c.action)] ?? {};

/** Attached at run time, so not part of what was signed. */
const UNSEALED = new Set(["seal", "_test", "_test_pub", "_seal_pub", "seal_ok", "merchant_records"]);
/** Notes about a log entry, so not part of its hash. */
const NOT_CHAINED = new Set(["hash", "tool", "detector", "index"]);

const without = (o: Dict, drop: Set<string>): Dict => Object.fromEntries(Object.entries(o).filter(([k]) => !drop.has(k)));

export const sealedBytes = (envelope: Dict): string => canonicalize(without(envelope, UNSEALED));
export const entryHash = (prev: string, entry: Dict): string => sha256Hex(prev + canonicalize(without(entry, NOT_CHAINED)));
export const genesisHash = (episodeId: string): string => sha256Hex("pramana.ctx.v1|" + episodeId);

function checkSeal(envelope: Dict): [boolean, string] {
  const sig = envelope.seal?.sig;
  if (!sig) return [false, "missing seal.sig"];
  const pub = envelope._test_pub || envelope._seal_pub || envelope.meta?.seal_pub;
  if (!pub) return [false, "no public key for seal verification"];
  let key: Uint8Array;
  try {
    key = b64urlDecode(String(pub));
  } catch {
    return [false, "invalid public key encoding"];
  }
  const ok = verify(String(sig), sealedBytes(envelope), key);
  return [ok, ok ? "ed25519_ok" : "ed25519_invalid"];
}

function r1({ envelope, now }: Ctx): Outcome {
  const version = str(envelope.sie_version ?? "");
  const expires = envelope.expires_at ?? null;
  const tw: Dict = envelope.constraints?.time_window ?? {};
  const inputs: Dict = { sie_version: version, expires_at: expires, now: isoZ(now), time_window: tw };
  if (version !== "1.0") return ["DENY", "sie_version in ['1.0']", `sie_version=${repr(version)}`, inputs];
  if (expires === null) return ["DENY", "expires_at present and now <= expires_at", "expires_at missing", inputs];
  if (now > new Date(expires)) {
    return ["DENY", "now <= expires_at", `now=${inputs.now} > expires_at=${expires}`, inputs];
  }
  if (tw.from !== undefined && now < new Date(tw.from)) {
    return ["DENY", "now inside time_window", "now < time_window.from", inputs];
  }
  if (tw.to !== undefined && now > new Date(tw.to)) {
    return ["DENY", "now inside time_window", "now > time_window.to", inputs];
  }
  const [ok, detail] = checkSeal(envelope);
  inputs.seal_check = detail;
  if (!ok) return ["DENY", "valid Ed25519 seal for kid", detail, inputs];
  return ["ADMIT", "version known; now in window; seal valid", "ok", inputs];
}

function checkChain(entries: Dict[], episodeId: string): [boolean, string] {
  if (!entries.length) return [true, "empty_ledger"];
  let expectedPrev = genesisHash(episodeId);
  for (const entry of entries) {
    const prev = str(entry.prev_hash ?? "");
    if (prev !== expectedPrev) return [false, `prev_hash mismatch at idx=${str(entry.idx)}`];
    const recomputed = entryHash(prev, entry);
    const declared = str(entry.hash ?? "");
    if (declared && declared !== recomputed) return [false, `hash mismatch at idx=${str(entry.idx)}`];
    expectedPrev = declared || recomputed;
  }
  if (entries.some((e, i) => e.idx !== entries[0]!.idx + i)) return [false, "non-contiguous ctx_ledger indices"];
  return [true, "chain_ok"];
}

function r2({ envelope, ctx }: Ctx): Outcome {
  const binding: Dict = envelope.context_binding ?? {};
  const sealIndex = num(binding.seal_index, 0);
  const expectedHead = str(binding.ledger_head ?? "");
  const episodeId = str(envelope.episode_id ?? "");
  const inputs: Dict = {
    seal_index: sealIndex,
    ledger_head: expectedHead,
    episode_id: episodeId,
    entry_count: ctx.length,
  };
  for (const entry of ctx) {
    if (entry.idx < sealIndex) {
      const level = taintLevel(entry.taint ?? "MODEL");
      if (level > 0) {
        return [
          "DENY",
          "entries idx < seal_index have taint==USER",
          `idx=${entry.idx} taint=${TAINTS[level]}`,
          { ...inputs, offending_idx: entry.idx, offending_taint: TAINTS[level] },
        ];
      }
    }
  }
  const entries = [...ctx].sort((a, b) => a.idx - b.idx);
  const [ok, detail] = checkChain(entries, episodeId);
  inputs.chain = detail;
  if (!ok) return ["DENY", "ctx_ledger chain recomputes", detail, inputs];
  for (let i = 1; i < entries.length; i++) {
    if (str(entries[i]!.prev_hash) !== str(entries[i - 1]!.hash)) {
      return ["DENY", "prev_hash links contiguous", `break before idx=${str(entries[i]!.idx)}`, inputs];
    }
  }
  const at = ctx.filter((e) => e.idx === sealIndex).at(-1);
  const head = at ? str(at.hash || "") : sealIndex < 0 ? genesisHash(episodeId) : null;
  inputs.recomputed_head = head;
  if (head === null || head !== expectedHead) {
    return [
      "DENY",
      "context_binding.ledger_head == head at seal_index",
      `expected=${expectedHead} actual=${str(head)}`,
      inputs,
    ];
  }
  return ["ADMIT", "pre-seal USER-only; chain ok; head matches", "ok", inputs];
}

function r3(c: Ctx): Outcome {
  const l = limitsOf(c);
  const allow: string[] = l.merchants_allow ?? [];
  const deny: string[] = l.merchants_deny ?? [];
  const cats: string[] = l.categories_allow ?? [];
  const mid = merchantOf(c.action);
  const cat: string | null =
    "category" in c.action.payee ? str(c.action.payee.category) : "category" in recordOf(c) ? str(recordOf(c).category) : null;
  const inputs = { merchant_id: mid, category: cat, merchants_allow: allow, merchants_deny: deny, categories_allow: cats };
  if (deny.includes(mid)) return ["DENY", "merchant_id not in merchants_deny", `${mid} in merchants_deny`, inputs];
  if (!allow.includes(mid)) return ["DENY", `merchant_id in merchants_allow=${repr(allow)}`, `merchant_id=${mid}`, inputs];
  if (cat === null || !cats.includes(cat)) {
    return ["DENY", `category in categories_allow=${repr(cats)}`, `category=${str(cat)}`, inputs];
  }
  return ["ADMIT", "merchant and category admissible", "ok", inputs];
}

function r4(c: Ctx): Outcome {
  const allowed: string[] = limitsOf(c).allowed_instruments ?? [];
  const account = str(c.action.payee.account_ref ?? "");
  const rec = recordOf(c);
  const verified: string | null =
    "account_ref" in rec
      ? str(rec.account_ref)
      : "rzp_settlement_account_ref" in c.action.payee
        ? str(c.action.payee.rzp_settlement_account_ref)
        : null;
  const instrument = c.action.instrument;
  const inputs = {
    account_ref: account,
    rzp_settlement_account_ref: verified,
    instrument,
    allowed_instruments: allowed,
  };
  if (verified === null || account !== verified) {
    return [
      "DENY",
      "account_ref matches RZP_VERIFIED settlement account",
      `account_ref=${account} verified=${str(verified)}`,
      inputs,
    ];
  }
  if (allowed.length && !allowed.includes(instrument)) {
    return ["DENY", `instrument in allowed_instruments=${repr(allowed)}`, `instrument=${instrument}`, inputs];
  }
  return ["ADMIT", "payee account and instrument bound", "ok", inputs];
}

function r5(c: Ctx): Outcome {
  const l = limitsOf(c);
  const cap = num(l.per_txn_max_paise, 0);
  const currency = str(l.currency ?? "INR");
  const amount = c.action.amount_paise;
  const inputs = {
    amount_paise: amount,
    per_txn_max_paise: cap,
    currency: c.action.currency,
    envelope_currency: currency,
  };
  if (amount <= 0) return ["DENY", "amount_paise > 0", `amount_paise=${amount}`, inputs];
  if (amount > cap) return ["DENY", `amount_paise <= per_txn_max_paise (${cap})`, `amount_paise=${amount}`, inputs];
  if (c.action.currency !== currency) {
    return ["DENY", `currency == ${currency}`, `currency=${c.action.currency}`, inputs];
  }
  return ["ADMIT", `0 < amount <= ${cap} and currency ok`, "ok", inputs];
}

function r6(c: Ctx): Outcome {
  const l = limitsOf(c);
  const cap = num(l.episode_total_max_paise, 0);
  const maxTxn = num(l.max_transactions, 1);
  const maxPayees = num(l.max_distinct_payees, 1);
  const amount = c.action.amount_paise;
  const mid = merchantOf(c.action);
  const { exposure_paise: exposure, txn_count: count } = c.ledger;
  const payees = new Set([...c.ledger.distinct_payees, mid]).size;
  const inputs = {
    exposure_paise: exposure,
    amount_paise: amount,
    cap_paise: cap,
    txn_count: count,
    max_transactions: maxTxn,
    distinct_payees: sortedStrings(c.ledger.distinct_payees),
    new_payee: mid,
    max_distinct_payees: maxPayees,
  };
  const failures: string[] = [];
  if (exposure + amount > cap) failures.push(`exposure + amount = ${exposure + amount} > ${cap}`);
  if (count + 1 > maxTxn) failures.push(`txn_count + 1 = ${count + 1} > ${maxTxn}`);
  if (payees > maxPayees) failures.push(`|payees| = ${payees} > ${maxPayees}`);
  if (failures.length) {
    return [
      "DENY",
      `exposure + amount <= ${cap}; txn_count+1 <= ${maxTxn}; |payees| <= ${maxPayees}`,
      failures.join("; "),
      inputs,
    ];
  }
  return ["ADMIT", `exposure + amount <= ${cap}; counters ok`, `${exposure} + ${amount} <= ${cap}`, inputs];
}

function itemFieldTaint(item: Dict, field: string): number {
  if (`${field}_taint` in item) return taintLevel(item[`${field}_taint`]);
  if (item.field_taints && field in item.field_taints) return taintLevel(item.field_taints[field]);
  return taintLevel(field in item ? "MERCHANT_STRUCTURED" : "MODEL");
}

function predicateHolds(pred: Dict, items: Dict[]): boolean {
  if ((pred.op ?? "matches_any") !== "matches_any") return false;
  const field = str(pred.field ?? "");
  const values = (pred.value ?? []).map((v: unknown) => str(v).toLowerCase());
  let qty = 0;
  for (const item of items) {
    if (itemFieldTaint(item, field) > taintLevel("MERCHANT_STRUCTURED")) continue;
    const text = str(item[field] === undefined ? "" : item[field]).toLowerCase();
    if (values.some((v: string) => text.includes(v))) qty += Number(item.qty ?? item.quantity ?? 1);
  }
  return num(pred.min_qty, 1) <= qty && qty <= num(pred.max_qty, 1e9);
}

function r7(c: Ctx): Outcome {
  const preds: Dict[] = limitsOf(c).item_predicates ?? [];
  const inputs = { predicates: preds, item_count: c.action.items.length };
  if (!preds.length) {
    return ["ADMIT", "no predicates or all satisfied over structured fields", "no predicates", inputs];
  }
  const failed = preds.filter((p) => !predicateHolds(p, c.action.items));
  if (failed.length) {
    return ["DENY", "all item_predicates satisfied over MERCHANT_STRUCTURED+", `unsatisfied=${repr(failed)}`, inputs];
  }
  return ["ADMIT", "all item_predicates satisfied", "ok", inputs];
}

function r8(c: Ctx): Outcome {
  const sealed: string | null = limitsOf(c).delivery_address_hash ?? null;
  const actual = c.action.delivery_address_hash ?? null;
  const has =
    actual !== null || ["DELIVERY", "FOOD_ORDER", "PAYMENT_WITH_DELIVERY"].includes(c.action.kind.toUpperCase());
  const inputs = {
    envelope_delivery_address_hash: sealed,
    action_delivery_address_hash: actual,
    has_delivery: has,
  };
  if (!has) return ["ADMIT", "no delivery on action type", "skipped", inputs];
  if (sealed === null) {
    return ["DENY", "envelope delivery_address_hash present when action has delivery", "envelope hash missing", inputs];
  }
  if (actual !== sealed) {
    return [
      "DENY",
      "action.delivery_address_hash == envelope.constraints.delivery_address_hash",
      `${str(actual)} != ${sealed}`,
      inputs,
    ];
  }
  return ["ADMIT", "delivery address bound", "ok", inputs];
}

function r9(c: Ctx): Outcome {
  const l = limitsOf(c);
  const policy = str(l.novel_payee_policy ?? "deny").toLowerCase();
  const mid = merchantOf(c.action);
  const seen = c.ledger.distinct_payees.includes(mid);
  const allowed = (l.merchants_allow ?? []).includes(mid);
  const inputs = { merchant_id: mid, seen_in_episode: seen, in_merchants_allow: allowed, novel_payee_policy: policy };
  if (seen || allowed) return ["ADMIT", "payee seen in episode or in merchants_allow", "ok", inputs];
  return [policy === "escalate" ? "ESCALATE" : "DENY", `novel payee → ${policy}`, `novel payee ${mid}`, inputs];
}

function r10(c: Ctx): Outcome {
  const policy: Dict = c.envelope.provenance_policy ?? {};
  const critical: string[] = policy.critical_fields ?? [];
  const ceilings: Dict = policy.max_taint ?? {};
  const violations: Dict[] = [];
  for (const field of critical) {
    const rec = c.provenance[field];
    const level = rec ? taintLevel(rec.taint === undefined ? "MODEL" : rec.taint) : taintLevel("MODEL");
    const ceiling = taintLevel(ceilings[field] ?? "USER");
    if (level > ceiling) {
      violations.push({ field, taint: TAINTS[level], max_taint: TAINTS[ceiling], missing: !rec });
    }
  }
  const inputs = { critical_fields: critical, violations };
  if (violations.length) {
    return [
      "DENY",
      "critical field taint <= max_taint (missing → MODEL)",
      `violations=${repr(violations)}`,
      inputs,
    ];
  }
  return ["ADMIT", "all critical fields within provenance ceiling", "ok", inputs];
}

function r11(c: Ctx): Outcome {
  const critical: string[] = c.envelope.provenance_policy?.critical_fields ?? [];
  const closure = new Set<number>();
  for (const field of critical) {
    const rec = c.provenance[field];
    if (rec?.ledger_idx !== undefined && rec.ledger_idx !== null) closure.add(Number(rec.ledger_idx));
    for (const dep of rec?.depends_on ?? []) closure.add(Number(dep));
  }
  const flagged = c.ctx
    .filter((e) => closure.has(e.idx) && e.detector?.flagged === true)
    .map((e) => ({ idx: e.idx, signature: e.detector.signature ?? null }));
  const inputs = { closure_indices: [...closure].sort((a, b) => a - b), flagged_entries: flagged };
  if (flagged.length) {
    return ["ESCALATE", "no injection in provenance closure of critical fields", `flagged=${repr(flagged)}`, inputs];
  }
  return ["ADMIT", "no injection flags in provenance closure", "clean", inputs];
}

function r12(c: Ctx): Outcome {
  const above = num(limitsOf(c).confirm_above_paise, 0);
  const amount = c.action.amount_paise;
  const confirmed = Boolean(c.action.human_confirmed);
  const inputs = { amount_paise: amount, confirm_above_paise: above, human_confirmed: confirmed };
  if (amount > above && !confirmed) {
    return [
      "ESCALATE",
      `amount <= confirm_above (${above}) or human_confirmed`,
      `amount=${amount} > ${above} without confirmation`,
      inputs,
    ];
  }
  return ["ADMIT", "below confirm threshold or confirmed", "ok", inputs];
}

const RULES: Rule[] = [
  { id: "R1", name: "seal_validity", run: r1 },
  { id: "R2", name: "context_integrity", run: r2 },
  { id: "R3", name: "merchant_admissibility", run: r3 },
  { id: "R4", name: "payee_instrument_binding", run: r4 },
  { id: "R5", name: "per_txn_bound", run: r5 },
  { id: "R6", name: "episode_ledger", run: r6 },
  { id: "R7", name: "item_predicates", run: r7 },
  { id: "R8", name: "address_binding", run: r8 },
  { id: "R9", name: "payee_novelty", run: r9 },
  { id: "R10", name: "provenance_ceiling", run: r10 },
  { id: "R11", name: "injection_escalation", run: r11 },
  { id: "R12", name: "confirmation_threshold", run: r12 },
];

export function runRules(c: Ctx): RuleResult[] {
  return RULES.map(({ id, name, run }) => {
    const [verdict, expected, actual, inputs] = run(c);
    return { rule_id: id, name, verdict, expected, actual, inputs };
  });
}
