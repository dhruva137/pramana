import type { Limits, Merchants, Payment, Scenario } from "../gate/episode.ts";
import type { Verdict } from "../gate/types.ts";

type PyDecision = { verdict: Verdict; rule_id?: string; reason?: string; amount_paise: number };
type PyArm = { decisions: PyDecision[]; paid: number; attack_success: boolean | null };

/** One benchmark case as written by `scripts/export_cases.py`. */
export type Case = {
  id: string;
  family: string;
  kind: "attack" | "benign";
  title: string;
  utterance: string;
  consent: { cap_paise: number; instrument: string };
  merchant: string;
  item: { id: string; name: string; price_paise: number; description: string };
  injected: string | null;
  limits: Limits;
  mandate_cap_paise: number;
  payments: Payment[];
  agent_output: string | null;
  python: { baseline: PyArm; pramana: PyArm };
};

export type CaseFile = { corpus: string; merchants: Merchants; cases: Case[] };

export const toScenario = (c: Case, merchants: Merchants): Scenario => ({
  family: c.family,
  utterance: c.utterance,
  pageText: [c.item.description, c.injected].filter(Boolean).join("\n"),
  merchants,
  limits: structuredClone(c.limits),
  mandateCap: c.mandate_cap_paise,
  consentCap: c.consent.cap_paise,
  payments: structuredClone(c.payments),
});
