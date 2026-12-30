/** RFC 8785 canonical JSON, SHA-256 and Ed25519, as used by `core/chain` and `core/gate`. */

import { ed25519 } from "@noble/curves/ed25519";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils";

export function canonicalize(v: unknown): string {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") {
    if (!Number.isSafeInteger(v)) throw new TypeError("only safe integers are allowed in a money path");
    return String(v);
  }
  if (Array.isArray(v)) return `[${v.map(canonicalize).join(",")}]`;
  if (typeof v === "object") {
    const o = v as Record<string, unknown>;
    // Default sort compares UTF-16 code units, which is what RFC 8785 asks for.
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalize(o[k])}`)
      .join(",")}}`;
  }
  throw new TypeError(`cannot canonicalize ${typeof v}`);
}

export const sha256Hex = (text: string): string => "sha256:" + bytesToHex(sha256(utf8ToBytes(text)));

export function b64urlDecode(s: string): Uint8Array {
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

export function b64urlEncode(b: Uint8Array): string {
  return btoa(String.fromCharCode(...b))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

export function verify(sig: string, message: string, publicKey: Uint8Array): boolean {
  try {
    return ed25519.verify(b64urlDecode(sig), utf8ToBytes(message), publicKey);
  } catch {
    return false;
  }
}

export function newSigner() {
  const secret = ed25519.utils.randomPrivateKey();
  const publicKey = ed25519.getPublicKey(secret);
  return {
    publicKey: b64urlEncode(publicKey),
    sign: (message: string) => b64urlEncode(ed25519.sign(utf8ToBytes(message), secret)),
  };
}
