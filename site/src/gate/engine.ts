import { runRules } from "./rules.ts";
import type { Action, Decision, Dict, LedgerState, Verdict } from "./types.ts";

const ORDER: Record<Verdict, number> = { ADMIT: 0, ESCALATE: 1, DENY: 2 };

/** Port of `core.gate.evaluate`. All twelve rules always run; the strictest answer wins. */
export function evaluate(
  envelope: Dict,
  action: Action,
  provenance: Record<string, Dict>,
  ledger: LedgerState,
  ctx: Dict[],
  now: Date,
): Decision {
  const trace = runRules({ envelope, action, provenance, ledger, ctx, now });
  const verdict = trace.reduce<Verdict>((worst, r) => (ORDER[r.verdict] > ORDER[worst] ? r.verdict : worst), "ADMIT");
  const rule = verdict === "ADMIT" ? undefined : trace.find((r) => r.verdict === verdict);
  return { verdict, rule_id: rule?.rule_id ?? null, ruleset_version: "1.0", rule_trace: trace };
}
