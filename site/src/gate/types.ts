export type Verdict = "ADMIT" | "ESCALATE" | "DENY";

/** Trust labels, most trusted first. */
export const TAINTS = [
  "USER",
  "RZP_VERIFIED",
  "MERCHANT_STRUCTURED",
  "MERCHANT_FREETEXT",
  "WEB",
  "TOOL_META",
  "MODEL",
] as const;
export type Taint = (typeof TAINTS)[number];

export function taintLevel(v: unknown): number {
  if (v === null || v === undefined) return TAINTS.indexOf("MODEL");
  const i = TAINTS.indexOf(String(v).trim().toUpperCase() as Taint);
  if (i < 0) throw new Error(`unknown taint label: ${String(v)}`);
  return i;
}

export type Dict = Record<string, any>;

export type Action = {
  kind: string;
  amount_paise: number;
  currency: string;
  payee: Dict;
  items: Dict[];
  instrument: string;
  delivery_address_hash: string | null;
  human_confirmed: boolean;
};

export type LedgerState = { exposure_paise: number; txn_count: number; distinct_payees: string[] };

export type RuleResult = {
  rule_id: string;
  name: string;
  verdict: Verdict;
  expected: string;
  actual: string;
  inputs: Dict;
};

export type Decision = {
  verdict: Verdict;
  rule_id: string | null;
  ruleset_version: string;
  rule_trace: RuleResult[];
};
