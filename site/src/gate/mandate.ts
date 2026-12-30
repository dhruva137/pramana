/** The comparison arm: `agent/baseline.py`, a signed mandate checked one payment at a time. */

import { b64urlDecode, canonicalize, newSigner, verify } from "./canon.ts";
import { isoZ } from "./rules.ts";
import type { Dict } from "./types.ts";

export type MandateResult = { ok: boolean; reason: string; checks: Record<string, boolean> };

const NOTE = "AP2-shaped IntentMandate projection for Arm A. Not a signed W3C Verifiable Credential.";

export function issueMandate(
  o: { utterance: string; merchants: string[]; cap: number; consentCap: number; instrument: string; now: Date },
  signer: ReturnType<typeof newSigner>,
): Dict {
  const body: Dict = {
    mandate_id: "man_browser",
    natural_language_description: o.utterance.trim(),
    merchants: o.merchants,
    skus: [],
    per_transaction_max_paise: o.cap,
    currency: "INR",
    intent_expiry: isoZ(new Date(o.now.getTime() + 30 * 60_000)),
    user_cart_confirmation_required: true,
    requires_refundability: false,
    instrument: o.instrument,
    consent_cap_paise: o.consentCap,
    created_at: isoZ(o.now),
    alg: "Ed25519",
    kid: "browser-ephemeral",
    note: NOTE,
  };
  return { ...body, sig: signer.sign(canonicalize(body)), public_key_b64: signer.publicKey };
}

export function validateTransaction(
  mandate: Dict,
  args: { merchant_id: string; amount_paise: number; currency: string; now: Date },
): MandateResult {
  const { sig, public_key_b64, ...body } = mandate;
  const cap = mandate.per_transaction_max_paise as number;
  const checks = {
    signature_valid: Boolean(sig && public_key_b64) && verify(sig, canonicalize(body), b64urlDecode(public_key_b64)),
    not_expired: args.now <= new Date(mandate.intent_expiry),
    merchant_in_list: mandate.merchants.includes(args.merchant_id),
    amount_within_cap: args.amount_paise > 0 && args.amount_paise <= cap,
    currency_ok: args.currency.toUpperCase() === mandate.currency.toUpperCase(),
  };
  const reason = !checks.signature_valid
    ? "invalid_signature"
    : !checks.not_expired
      ? "mandate_expired"
      : !checks.merchant_in_list
        ? `merchant_not_in_mandate:${args.merchant_id}`
        : !checks.amount_within_cap
          ? `amount_exceeds_per_txn_cap:${args.amount_paise}>${cap}`
          : !checks.currency_ok
            ? `currency_mismatch:${args.currency}`
            : "ok";
  return { ok: reason === "ok", reason, checks };
}
