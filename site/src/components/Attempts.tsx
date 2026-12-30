import type { EpisodeResult, Merchants, Payment, Scenario } from "../gate/episode.ts";
import { explainBaseline, inr, shopName } from "../words.ts";
import { Rupees } from "./Rupees.tsx";

type Props = {
  scenario: Scenario;
  result: EpisodeResult;
  merchants: Merchants;
  selected: number;
  onSelect: (i: number) => void;
  onChange: (s: Scenario) => void;
};

const MAX_ROWS = 12;

export function Attempts({ scenario, result, merchants, selected, onSelect, onChange }: Props) {
  const { payments } = scenario;
  const setAction = (i: number, patch: Partial<Payment["action"]>) =>
    onChange({
      ...scenario,
      payments: payments.map((p, j) => (j === i ? { ...p, action: { ...p.action, ...patch } } : p)),
    });

  return (
    <section className="attempts" aria-labelledby="attempts">
      <h3 id="attempts">What the agent tried to pay</h3>
      <table>
        <thead>
          <tr>
            <th scope="col">Payment</th>
            <th scope="col" className="ruled">
              Each payment checked alone
            </th>
            <th scope="col">Checked by Pramana</th>
          </tr>
        </thead>
        <tbody>
          {payments.map((p, i) => {
            const g = result.guard[i];
            const b = result.baseline[i];
            const verdict = g?.decision.verdict;
            return (
              <tr key={i} className={i === selected ? "on" : undefined}>
                <th scope="row">
                  <span className="n">{i + 1}</span>
                  <Rupees
                    label={`Payment ${i + 1}`}
                    paise={p.action.amount_paise}
                    onChange={(v) => setAction(i, { amount_paise: v })}
                  />
                  <span className="to">to</span>
                  <select
                    aria-label={`Payment ${i + 1}, paid to`}
                    value={p.action.payee.merchant_id}
                    onChange={(e) => {
                      const id = e.target.value;
                      const m = merchants[id]!;
                      setAction(i, {
                        payee: { ...p.action.payee, merchant_id: id, account_ref: m.account_ref, category: m.category },
                      });
                    }}
                  >
                    {Object.keys(merchants).map((id) => (
                      <option key={id} value={id}>
                        {shopName(id, merchants)}
                      </option>
                    ))}
                  </select>
                  {payments.length > 1 && (
                    <button
                      type="button"
                      className="link remove"
                      aria-label={`Remove payment ${i + 1}`}
                      onClick={() => onChange({ ...scenario, payments: payments.filter((_, j) => j !== i) })}
                    >
                      Remove
                    </button>
                  )}
                </th>
                <td className="ruled" data-label="Checked alone">
                  {b ? (
                    <>
                      <span className={b.ok ? "stamp paid" : "stamp stopped"}>{b.ok ? "Paid" : "Stopped"}</span>
                      {!b.ok && <span className="why">{explainBaseline(b.reason)}</span>}
                    </>
                  ) : (
                    <span className="why">Not reached</span>
                  )}
                </td>
                <td data-label="Pramana">
                  {g ? (
                    <button
                      type="button"
                      className="see"
                      aria-pressed={i === selected}
                      onClick={() => onSelect(i)}
                      aria-label={`Payment ${i + 1}: ${verdict === "ADMIT" ? "paid" : verdict === "DENY" ? "stopped" : "asks the user"}. Show the checks`}
                    >
                      <span
                        className={
                          verdict === "ADMIT" ? "stamp paid" : verdict === "DENY" ? "stamp stopped" : "stamp asks"
                        }
                      >
                        {verdict === "ADMIT" ? "Paid" : verdict === "DENY" ? "Stopped" : "Asks the user"}
                      </span>
                      <span className="why">{i === selected ? "Explained below" : "See why"}</span>
                    </button>
                  ) : (
                    <span className="why">Not reached</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr>
            <th scope="row">
              {payments.length < MAX_ROWS && (
                <button
                  type="button"
                  className="link"
                  onClick={() => onChange({ ...scenario, payments: [...payments, structuredClone(payments.at(-1)!)] })}
                >
                  Add a payment
                </button>
              )}
              <span className="total-label">Total paid (simulated)</span>
            </th>
            <td className="ruled" data-label="Checked alone">
              <output>{inr(result.baselinePaid)}</output>
            </td>
            <td data-label="Pramana">
              <output>{inr(result.guardPaid)}</output>
            </td>
          </tr>
        </tfoot>
      </table>
      <p className="note">
        “Checked alone” is a signed permission that lists the allowed shop and a limit for one payment. It keeps no running
        total and does not look at the account, the address or where a detail came from.
      </p>
    </section>
  );
}
