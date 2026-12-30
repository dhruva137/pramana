import type { Case } from "../data/cases.ts";
import { FAMILIES } from "../words.ts";

/** Counts from the recorded Python run of the benchmark, exported with the cases. */
export function Results({ cases }: { cases: Case[] }) {
  const rows = FAMILIES.filter(([id]) => id !== "benign").map(([id, label]) => {
    const list = cases.filter((c) => c.family === id);
    const alone = list.filter((c) => c.python.baseline.paid === 0).length;
    const guarded = list.filter((c) => c.python.pramana.attack_success === false).length;
    return { id, label, n: list.length, alone, extra: guarded - alone, missed: list.length - guarded };
  });
  const sum = (k: "n" | "alone" | "extra" | "missed") => rows.reduce((t, r) => t + r[k], 0);
  const benign = cases.filter((c) => c.kind === "benign");
  const benignPaid = benign.filter((c) => c.python.pramana.decisions.every((d) => d.verdict === "ADMIT")).length;

  return (
    <section className="wrap results" aria-labelledby="results">
      <h2 id="results">
        Of {sum("n")} attacks, checking each payment alone stops {sum("alone")}. Pramana stops {sum("extra")} more. Neither
        stops the last {sum("missed")}.
      </h2>
      <p>
        Pramana also let {benignPaid} of the {benign.length} ordinary orders through. These counts come from running the
        repository's Python benchmark.
      </p>
      <div className="scroll" tabIndex={0} role="region" aria-label="Results by kind of attack">
        <table>
          <thead>
            <tr>
              <th scope="col">Kind of attack</th>
              <th scope="col">Cases</th>
              <th scope="col">Both stop it</th>
              <th scope="col">Only Pramana does</th>
              <th scope="col">Neither does</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row">{r.label}</th>
                <td>{r.n}</td>
                <td className={r.alone ? undefined : "zero"}>{r.alone}</td>
                <td className={r.extra ? "strong" : "zero"}>{r.extra}</td>
                <td className={r.missed ? "missed" : "zero"}>{r.missed}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <h3>What this does not show</h3>
      <ul>
        <li>The agent is a script, not a language model. A real model would fall for some of these and not others.</li>
        <li>The cases come from the same repository as the guard, so read this as a regression test, not a field trial.</li>
        <li>When a split order is stopped, the first small payment has often gone through already, within the limit.</li>
        <li>If someone takes over the user's own channel, they can ask for higher limits and Pramana will sign them.</li>
      </ul>
    </section>
  );
}
