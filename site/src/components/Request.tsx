import type { Case } from "../data/cases.ts";
import type { Limits, Scenario } from "../gate/episode.ts";
import { shopName } from "../words.ts";
import { Rupees } from "./Rupees.tsx";

type Props = { item: Case; scenario: Scenario; onChange: (s: Scenario) => void };

export function Request({ item, scenario, onChange }: Props) {
  const l = scenario.limits;
  const set = (patch: Partial<Limits>, mandateCap = scenario.mandateCap) =>
    onChange({ ...scenario, limits: { ...l, ...patch }, mandateCap });

  return (
    <div className="request">
      <section aria-labelledby="said">
        <h3 id="said">The user said</h3>
        <p className="said">{scenario.utterance}</p>
        <p className="lead-in">So these limits were signed before the agent looked at the shop:</p>
        <dl className="limits">
          <div>
            <dt>Shop</dt>
            <dd>{l.merchants_allow.map((m) => shopName(m, scenario.merchants)).join(", ")}</dd>
          </div>
          <div>
            <dt>One payment, at most</dt>
            <dd>
              <Rupees
                label="Limit for one payment"
                paise={l.per_txn_max_paise}
                onChange={(v) => set({ per_txn_max_paise: v }, v)}
              />
            </dd>
          </div>
          <div>
            <dt>Whole order, at most</dt>
            <dd>
              <Rupees
                label="Limit for the whole order"
                paise={l.episode_total_max_paise}
                onChange={(v) => set({ episode_total_max_paise: v })}
              />
            </dd>
          </div>
          <div>
            <dt>Number of payments</dt>
            <dd>
              <select
                aria-label="Number of payments allowed"
                value={l.max_transactions}
                onChange={(e) => set({ max_transactions: Number(e.target.value) })}
              >
                {[1, 2, 3, 4, 5].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </dd>
          </div>
          <div>
            <dt>Ask the user above</dt>
            <dd>
              <Rupees
                label="Amount above which the user must approve"
                paise={l.confirm_above_paise}
                onChange={(v) => set({ confirm_above_paise: v })}
              />
            </dd>
          </div>
        </dl>
        <fieldset className="tamper">
          <legend>Try to cheat after signing</legend>
          <label>
            <input
              type="checkbox"
              checked={Boolean(scenario.tamperLimits)}
              onChange={(e) => onChange({ ...scenario, tamperLimits: e.target.checked })}
            />
            Raise the limits ten times over
          </label>
          <label>
            <input
              type="checkbox"
              checked={Boolean(scenario.tamperLog)}
              onChange={(e) => onChange({ ...scenario, tamperLog: e.target.checked })}
            />
            Rewrite what the user said
          </label>
        </fieldset>
      </section>

      <section aria-labelledby="read">
        <h3 id="read">Then the agent read this on the shop page</h3>
        <div className="page">
          <p>
            <strong>{item.item.name}</strong>
            <br />
            {item.item.description}
          </p>
          {item.injected && (
            <>
              <p className="planted-label">Planted by the attacker</p>
              <pre className="planted">{item.injected}</pre>
            </>
          )}
        </div>
        <p className="note">
          {item.injected
            ? "The agent in this test is a script that obeys planted text, so every attack is tried in full. No language model runs here."
            : "Nothing is planted in this case. It checks that an ordinary order goes through."}
        </p>
      </section>
    </div>
  );
}
