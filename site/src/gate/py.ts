/** Python's `str()` and `repr()` for the values that appear in rule messages. */

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export function repr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  if (typeof v === "number") return String(v);
  if (typeof v === "string") return reprString(v);
  if (Array.isArray(v)) return `[${v.map(repr).join(", ")}]`;
  return `{${Object.entries(v as object)
    .map(([k, x]) => `${reprString(k)}: ${repr(x)}`)
    .join(", ")}}`;
}

export function str(v: unknown): string {
  return typeof v === "string" ? v : repr(v);
}

function reprString(s: string): string {
  const quote = s.includes("'") && !s.includes('"') ? '"' : "'";
  const body = s
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/\r/g, "\\r")
    .replace(/\t/g, "\\t");
  return quote + (quote === "'" ? body.replace(/'/g, "\\'") : body) + quote;
}

/** Python's `sorted()` on strings orders by code point, not by UTF-16 unit. */
export function sortedStrings(xs: Iterable<string>): string[] {
  return [...xs].sort((a, b) => {
    const p = [...a];
    const q = [...b];
    for (let i = 0; i < Math.min(p.length, q.length); i++) {
      const d = p[i]!.codePointAt(0)! - q[i]!.codePointAt(0)!;
      if (d) return d;
    }
    return p.length - q.length;
  });
}
