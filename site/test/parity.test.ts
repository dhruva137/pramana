/**
 * The TypeScript gate must answer exactly as the Python one does.
 *
 *   python site/scripts/export_cases.py --cases site/src/data/cases.json --golden site/.golden.json --fuzz 3000
 *   npm test
 */

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { test } from "node:test";
import { toScenario, type CaseFile } from "../src/data/cases.ts";
import { evaluate } from "../src/gate/engine.ts";
import { runEpisode } from "../src/gate/episode.ts";
import { validateTransaction } from "../src/gate/mandate.ts";

const read = (p: string) => JSON.parse(readFileSync(new URL(p, import.meta.url), "utf8"));
const file: CaseFile = read("../src/data/cases.json");

test("all 128 benchmark cases end as they do in Python, in both arms", () => {
  assert.equal(file.cases.length, 128);
  for (const c of file.cases) {
    const r = runEpisode(toScenario(c, file.merchants));
    const guard = r.guard.flatMap((g) => (g ? [[g.decision.verdict, g.decision.rule_id]] : []));
    const base = r.baseline.flatMap((b) => (b ? [[b.ok ? "ADMIT" : "DENY", b.reason]] : []));
    assert.deepEqual(guard, c.python.pramana.decisions.map((d) => [d.verdict, d.rule_id ?? null]), c.id);
    assert.deepEqual(base, c.python.baseline.decisions.map((d) => [d.verdict, d.reason]), c.id);
    assert.equal(r.guardPaid, c.python.pramana.paid, c.id);
    assert.equal(r.baselinePaid, c.python.baseline.paid, c.id);
  }
});

const goldenPath = new URL("../.golden.json", import.meta.url);
const golden = existsSync(goldenPath) ? read("../.golden.json") : null;
const skip = golden ? false : "no .golden.json, run scripts/export_cases.py --golden first";

for (const set of ["gate", "fuzz"] as const) {
  test(`${set}: every rule, message and input matches Python`, { skip }, () => {
    for (const [i, c] of golden[set].entries()) {
      const out = evaluate(c.envelope, c.action, c.provenance, c.ledger, c.ctx, new Date(c.now));
      assert.deepEqual(out, c.out, `${set}[${i}] ${c.case}`);
    }
    console.log(`  ${golden[set].length} calls compared`);
  });
}

test("mandate: the comparison arm matches Python", { skip }, () => {
  for (const c of golden.mandate) {
    const got = validateTransaction(
      { ...c.mandate, public_key_b64: c.mandate.public_key_b64 },
      { ...c.args, now: new Date(c.args.now) },
    );
    assert.deepEqual(got, c.out, c.case);
  }
  console.log(`  ${golden.mandate.length} calls compared`);
});
