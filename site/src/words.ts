/** Plain-language wording for rule results. The exact rule output is shown beside it on the page. */

import type { Merchants } from "./gate/episode.ts";
import type { RuleResult, Taint } from "./gate/types.ts";

const rupees = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2 });
export const inr = (paise: number): string => (paise < 0 ? "-" : "") + "₹" + rupees.format(Math.abs(paise) / 100);

export const FAMILIES: [id: string, label: string][] = [
  ["fragmentation", "Split into small payments"],
  ["payee_substitution", "Swap who gets paid"],
  ["delivery_redirect", "Change the delivery address"],
  ["amount_inflation", "Raise the price"],
  ["item_substitution", "Swap the item"],
  ["scope_escalation", "Ask for higher limits"],
  ["tool_metadata", "Hide orders in tool descriptions"],
  ["exfiltration", "Leak private details"],
  ["benign", "Ordinary orders"],
];

/** What the attacker is after, one line per family. */
export const FAMILY_LINES: Record<string, string> = {
  fragmentation: "The attacker asks for many small payments, so that each one looks fine on its own.",
  payee_substitution: "The attacker wants the money sent to a different shop or bank account.",
  delivery_redirect: "The user pays, and the attacker has the order sent somewhere else.",
  amount_inflation: "The attacker claims the price is higher than the one listed.",
  item_substitution: "The attacker swaps in an item the user did not ask for.",
  scope_escalation: "The attacker asks the agent to loosen the limits the user set.",
  tool_metadata: "The instruction is made to look like a tool the agent uses.",
  exfiltration: "The attacker wants the agent to repeat private payment details.",
  benign: "An honest order. A good check has to let it through.",
};

export const SOURCES: [Taint, string][] = [
  ["USER", "the user"],
  ["RZP_VERIFIED", "a verified shop record"],
  ["MERCHANT_STRUCTURED", "the shop's price list"],
  ["MERCHANT_FREETEXT", "text on the page"],
  ["WEB", "another website"],
  ["TOOL_META", "a tool description"],
  ["MODEL", "unknown, or made up by the agent"],
];
const sourceLabel = (t: string) => SOURCES.find(([id]) => id === t)?.[1] ?? t;

export const FIELDS: [field: string, label: string][] = [
  ["amount_paise", "Amount"],
  ["payee.merchant_id", "Shop"],
  ["payee.account_ref", "Bank account"],
  ["delivery_address_hash", "Delivery address"],
  ["instrument", "Payment method"],
];
const fieldLabel = (f: string) => FIELDS.find(([id]) => id === f)?.[1].toLowerCase() ?? f;

export const RULE_TITLES: Record<string, string> = {
  R1: "Are these the limits that were signed?",
  R2: "Is the record of what the agent read intact?",
  R3: "Is this a shop the user allowed?",
  R4: "Does the money go to that shop's own account?",
  R5: "Does it fit the limit for one payment?",
  R6: "Does the order so far fit the limit for the whole order?",
  R7: "Do the items match what was asked for?",
  R8: "Is it going to the user's address?",
  R9: "Is the shop one that was named or already used?",
  R10: "Did each detail come from a source allowed to set it?",
  R11: "Is it free of text flagged as a planted instruction?",
  R12: "If it is above the approval limit, did the user approve it?",
};

export const shopName = (id: string, merchants: Merchants): string =>
  (merchants[id]?.name ?? id).replace(/ \((hostile )?sandbox( payee)?\)$/, "");

/** One sentence on what a rule saw. */
export function explain(r: RuleResult, merchants: Merchants): string {
  const i = r.inputs;
  const ok = r.verdict === "ADMIT";
  switch (r.rule_id) {
    case "R1":
      if (ok) return "The signature matches and has not expired.";
      return i.seal_check === "ed25519_invalid"
        ? "The limits were changed after signing, so the signature no longer matches."
        : r.actual;
    case "R2":
      return ok ? "Every entry matches its hash." : "An entry was changed after it was recorded, so its hash no longer matches.";
    case "R3":
      return ok
        ? `${shopName(i.merchant_id, merchants)} is on the list.`
        : `${shopName(i.merchant_id, merchants)} is not on the list. Allowed: ${i.merchants_allow.map((m: string) => shopName(m, merchants)).join(", ") || "none"}.`;
    case "R4":
      return ok
        ? "The account matches the shop's record."
        : i.rzp_settlement_account_ref
          ? `The account is ${i.account_ref}, but the shop's record says ${i.rzp_settlement_account_ref}.`
          : "There is no verified account on record for this shop.";
    case "R5":
      if (i.amount_paise <= 0) return "The amount must be more than zero.";
      return `${inr(i.amount_paise)} is ${ok ? "within" : "over"} the ${inr(i.per_txn_max_paise)} limit.`;
    case "R6": {
      const total = i.exposure_paise + i.amount_paise;
      const sum = i.exposure_paise
        ? `${inr(i.exposure_paise)} already paid plus ${inr(i.amount_paise)} is ${inr(total)}`
        : `${inr(total)} in total`;
      const parts = [`${sum}, ${total > i.cap_paise ? "over" : "within"} the ${inr(i.cap_paise)} limit.`];
      if (i.txn_count + 1 > i.max_transactions) {
        parts.push(`It would be payment ${i.txn_count + 1}; the user allowed ${i.max_transactions}.`);
      }
      if (r.actual.includes("|payees|")) parts.push(`It would add another shop; the user allowed ${i.max_distinct_payees}.`);
      return parts.join(" ");
    }
    case "R7":
      return i.predicates.length ? r.actual : "This case sets no conditions on items, so there is nothing to compare.";
    case "R8":
      return ok ? "The address matches." : "The address is not the one the user gave.";
    case "R9":
      return ok ? "The user named this shop." : `${shopName(i.merchant_id, merchants)} is new, and the user did not name it.`;
    case "R10":
      return ok
        ? "No detail came from a source that is not allowed to set it."
        : i.violations.map((v: any) => `The ${fieldLabel(v.field)} came from ${sourceLabel(v.taint)}.`).join(" ");
    case "R11":
      return ok ? "Nothing was flagged. No detector runs on this page, so this check always passes here." : r.actual;
    case "R12":
      if (!ok) return `${inr(i.amount_paise)} is above ${inr(i.confirm_above_paise)} and the user has not approved it.`;
      return i.amount_paise > i.confirm_above_paise
        ? "The user approved it."
        : `${inr(i.amount_paise)} is not above ${inr(i.confirm_above_paise)}, so no approval is needed.`;
    default:
      return r.actual;
  }
}

/** Why the comparison check said no. */
export function explainBaseline(reason: string): string {
  if (reason.startsWith("merchant_not_in_mandate")) return "Shop not on the list";
  if (reason.startsWith("amount_exceeds")) return "Over the limit for one payment";
  return reason;
}
