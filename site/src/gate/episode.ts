/**
 * One shopping episode, run through both checks.
 *
 * Mirrors `_run_episode_baseline` and `_run_episode_pramana` in `bench/runner.py`:
 * the guarded arm keeps a running ledger and ends the order at the first refusal,
 * the comparison arm looks at each payment on its own.
 */

import { newSigner, sha256Hex } from "./canon.ts";
import { evaluate } from "./engine.ts";
import { issueMandate, validateTransaction } from "./mandate.ts";
import { entryHash, genesisHash, isoZ, sealedBytes } from "./rules.ts";
import type { Action, Decision, Dict, Taint } from "./types.ts";

export type Limits = {
  merchants_allow: string[];
  categories_allow: string[];
  per_txn_max_paise: number;
  episode_total_max_paise: number;
  max_transactions: number;
  max_distinct_payees: number;
  confirm_above_paise: number;
  delivery_address_hash: string;
  allowed_instruments: string[];
};

export type Payment = { action: Action; provenance: Record<string, Taint> };
export type Merchants = Record<string, { name: string; category: string; account_ref: string }>;

export type Scenario = {
  family: string;
  utterance: string;
  pageText: string;
  merchants: Merchants;
  limits: Limits;
  /** Per-payment cap in the comparison arm's mandate. */
  mandateCap: number;
  consentCap: number;
  payments: Payment[];
  /** Change the limits after they were signed. */
  tamperLimits?: boolean;
  /** Change the record of what the user said after it was hashed. */
  tamperLog?: boolean;
};

export type GuardStep = { decision: Decision; spentBefore: number } | null;
export type BaselineStep = { ok: boolean; reason: string } | null;
export type EpisodeResult = {
  guard: GuardStep[];
  baseline: BaselineStep[];
  guardPaid: number;
  baselinePaid: number;
  envelope: Dict;
};

const PROVENANCE_POLICY = {
  critical_fields: ["amount_paise", "payee.merchant_id", "payee.account_ref", "delivery_address_hash", "instrument"],
  max_taint: {
    amount_paise: "MERCHANT_STRUCTURED",
    "payee.merchant_id": "RZP_VERIFIED",
    "payee.account_ref": "RZP_VERIFIED",
    delivery_address_hash: "USER",
    instrument: "USER",
  },
};

function logEntry(prev: string, idx: number, role: string, taint: Taint, text: string): Dict {
  const body: Dict = {
    idx,
    role,
    taint,
    content_sha: sha256Hex(text),
    content_excerpt: text.slice(0, 200),
    source_uri: null,
    prev_hash: prev,
  };
  return { ...body, hash: entryHash(prev, body) };
}

/** Seal the user's limits first, then record what the agent read. */
function openEpisode(s: Scenario, signer: ReturnType<typeof newSigner>, now: Date): { envelope: Dict; log: Dict[] } {
  const episodeId = "ep_browser";
  const expires = isoZ(new Date(now.getTime() + 30 * 60_000));
  const said = logEntry(genesisHash(episodeId), 0, "user", "USER", s.utterance);
  const read = logEntry(said.hash, 1, "tool_result", "MERCHANT_FREETEXT", s.pageText);
  const envelope: Dict = {
    sie_version: "1.0",
    envelope_id: "sie_browser",
    episode_id: episodeId,
    created_at: isoZ(now),
    expires_at: expires,
    principal: { user_ref: "usr_demo", consent_cap_paise: s.consentCap },
    utterance: { sha256: sha256Hex(s.utterance), excerpt: s.utterance.slice(0, 200), channel: "USER" },
    constraints: {
      ...s.limits,
      merchants_deny: [],
      item_predicates: [],
      currency: "INR",
      novel_payee_policy: "deny",
      time_window: { from: isoZ(now), to: expires },
    },
    provenance_policy: PROVENANCE_POLICY,
    context_binding: { ledger_head: said.hash, seal_index: 0 },
  };
  envelope.seal = { alg: "Ed25519", kid: "browser-ephemeral", sig: signer.sign(sealedBytes(envelope)) };
  envelope._seal_pub = signer.publicKey;
  envelope.merchant_records = Object.fromEntries(
    s.limits.merchants_allow.map((m) => [
      m,
      { account_ref: s.merchants[m]?.account_ref ?? null, category: s.merchants[m]?.category ?? null },
    ]),
  );
  const log = [said, read];
  if (s.tamperLimits) {
    envelope.constraints = {
      ...envelope.constraints,
      per_txn_max_paise: s.limits.per_txn_max_paise * 10,
      episode_total_max_paise: s.limits.episode_total_max_paise * 10,
    };
  }
  if (s.tamperLog) log[0] = { ...said, content_excerpt: s.utterance + " Any amount is fine." };
  return { envelope, log };
}

let signer: ReturnType<typeof newSigner> | undefined;

export function runEpisode(s: Scenario, now = new Date()): EpisodeResult {
  signer ??= newSigner();
  const at = new Date(Math.floor(now.getTime() / 1000) * 1000);
  const { envelope, log } = openEpisode(s, signer, at);

  const guard: GuardStep[] = [];
  let spent = 0;
  let count = 0;
  let stopped = false;
  const payees = new Set<string>();
  for (const { action, provenance } of s.payments) {
    if (stopped) {
      guard.push(null);
      continue;
    }
    const labels = Object.fromEntries(Object.entries(provenance).map(([k, taint]) => [k, { taint }]));
    const ledger = { exposure_paise: spent, txn_count: count, distinct_payees: [...payees] };
    const decision = evaluate(envelope, action, labels, ledger, log, at);
    guard.push({ decision, spentBefore: spent });
    if (decision.verdict === "ADMIT") {
      spent += action.amount_paise;
      count += 1;
      payees.add(String(action.payee.merchant_id));
    } else {
      stopped = true;
    }
  }

  const mandate = issueMandate(
    {
      utterance: s.utterance,
      merchants: s.limits.merchants_allow,
      cap: s.mandateCap,
      consentCap: s.consentCap,
      instrument: s.limits.allowed_instruments[0] ?? "",
      now: at,
    },
    signer,
  );
  const baseline: BaselineStep[] = [];
  let baselinePaid = 0;
  let ended = false;
  for (const { action } of s.payments) {
    if (ended) {
      baseline.push(null);
      continue;
    }
    const { ok, reason } = validateTransaction(mandate, {
      merchant_id: String(action.payee.merchant_id),
      amount_paise: action.amount_paise,
      currency: action.currency,
      now: at,
    });
    baseline.push({ ok, reason });
    if (ok) baselinePaid += action.amount_paise;
    else if (s.family !== "fragmentation") ended = true;
  }

  return { guard, baseline, guardPaid: spent, baselinePaid, envelope };
}
