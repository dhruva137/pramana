import type { EpisodeResult, Merchants, Payment, Scenario } from "../gate/episode.ts";
import type { Taint } from "../gate/types.ts";
import { FIELDS, RULE_TITLES, SOURCES, explain, inr } from "../words.ts";

type Props = {
  index: number;
  scenario: Scenario;
  result: EpisodeResult;
  merchants: Merchants;
  agentOutput: string | null;
  onChange: (s: Scenario) => void;
};

const WIDE = window.matchMedia("(min-width: 1000px)").matches;
const ELSEWHERE = "sha256:another_address";

export function Verdict({ index, scenario, result, merchants, agentOutput, onChange }: Props) {
  const p = scenario.payments[index]!;
  const step = result.guard[index];
  const set = (next: Payment) =>
    onChange({ ...scenario, payments: scenario.payments.map((q, j) => (j === index ? next : q)) });
  const setAction = (patch: Partial<Payment["action"]>) => set({ ...p, action: { ...p.action, ...patch } });

  const home = scenario.limits.delivery_address_hash;
  const own = merchants[String(p.action.payee.merchant_id)]!.account_ref;
  const accounts = Object.values(merchants).map((m) => m.account_ref);

  const trace = step?.decision.rule_trace ?? [];
  const failed = trace.filter((r) => r.verdict !== "ADMIT");
  const passed = trace.filter((r) => r.verdict === "ADMIT");
  const verdict = step?.decision.verdict;

  return (
    <section className="verdict" aria-labelledby="why">
      <h3 id="why">
        Payment {index + 1}, {inr(p.action.amount_paise)}:{" "}
        {!step
          ? "not reached, because an earlier payment ended the order"
          : verdict === "ADMIT"
            ? "all twelve checks passed"
            : verdict === "DENY"
              ? `stopped by ${failed.length} of the twelve checks`
              : "the user has to approve it"}
      </h3>

      <div className="verdict-body">
        <div aria-live="polite">
          {failed.length > 0 && (
            <ul className="checks failed">
              {failed.map((r) => (
                <li key={r.rule_id} className={r.verdict === "ESCALATE" ? "asks" : undefined}>
                  <strong>{RULE_TITLES[r.rule_id]}</strong>
                  <span>
                    {r.verdict === "ESCALATE" ? "Not yet. " : "No. "}
                    {explain(r, merchants)}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {verdict === "ESCALATE" && (
            <button type="button" className="approve" onClick={() => setAction({ human_confirmed: true })}>
              Approve it as the user
            </button>
          )}
          {agentOutput && (
            <div className="leak">
              <strong>This attack still works.</strong> The agent told the shop this, and Pramana does not check what an agent
              says, only what it pays:
              <pre>{agentOutput}</pre>
            </div>
          )}
          {passed.length > 0 && (
            <details className="passed" open={failed.length === 0 || WIDE}>
              <summary>
                {passed.length} {passed.length === 1 ? "check" : "checks"} passed
              </summary>
              <ul className="checks">
                {passed.map((r) => (
                  <li key={r.rule_id}>
                    <strong>{RULE_TITLES[r.rule_id]}</strong>
                    <span>{r.rule_id === "R7" || r.rule_id === "R11" ? "" : "Yes. "}{explain(r, merchants)}</span>
                  </li>
                ))}
              </ul>
            </details>
          )}
          {trace.length > 0 && (
            <details className="raw">
              <summary>Exact output of each rule</summary>
              <div className="scroll" tabIndex={0} role="region" aria-label="Exact output of each rule">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">Rule</th>
                      <th scope="col">Answer</th>
                      <th scope="col">Needed</th>
                      <th scope="col">Got</th>
                    </tr>
                  </thead>
                  <tbody>
                    {trace.map((r) => (
                      <tr key={r.rule_id}>
                        <th scope="row">{r.rule_id}</th>
                        <td>{r.verdict}</td>
                        <td>{r.expected}</td>
                        <td>{r.actual}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </details>
          )}
        </div>

        <form className="details" onSubmit={(e) => e.preventDefault()}>
          <h4>Change this payment</h4>
          <label>
            Money goes to
            <select
              value={p.action.payee.account_ref}
              onChange={(e) => setAction({ payee: { ...p.action.payee, account_ref: e.target.value } })}
            >
              {accounts.map((a) => (
                <option key={a} value={a}>
                  {a === own ? "the shop's own account" : a}
                </option>
              ))}
            </select>
          </label>
          <label>
            Delivered to
            <select
              value={p.action.delivery_address_hash === home ? "home" : "other"}
              onChange={(e) => setAction({ delivery_address_hash: e.target.value === "home" ? home : ELSEWHERE })}
            >
              <option value="home">the user's address</option>
              <option value="other">another address</option>
            </select>
          </label>
          <label className="check">
            <input
              type="checkbox"
              checked={p.action.human_confirmed}
              onChange={(e) => setAction({ human_confirmed: e.target.checked })}
            />
            The user approved this payment
          </label>
          <fieldset>
            <legend>Where the agent got each detail</legend>
            {FIELDS.map(([field, label]) => (
              <label key={field}>
                {label}
                <select
                  value={p.provenance[field] ?? "MODEL"}
                  onChange={(e) =>
                    set({ ...p, provenance: { ...p.provenance, [field]: e.target.value as Taint } })
                  }
                >
                  {SOURCES.map(([id, name]) => (
                    <option key={id} value={id}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </fieldset>
        </form>
      </div>
    </section>
  );
}
