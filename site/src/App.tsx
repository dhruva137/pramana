import { useEffect, useMemo, useState } from "react";
import { Attempts } from "./components/Attempts.tsx";
import { CaseIndex } from "./components/CaseIndex.tsx";
import { Request } from "./components/Request.tsx";
import { Results } from "./components/Results.tsx";
import { Verdict } from "./components/Verdict.tsx";
import raw from "./data/cases.json";
import { toScenario, type CaseFile } from "./data/cases.ts";
import { runEpisode, type Scenario } from "./gate/episode.ts";
import { FAMILY_LINES } from "./words.ts";

const { cases, merchants } = raw as unknown as CaseFile;
const FIRST = "f3_001";
const REPO = "https://github.com/dhruva137/pramana";

const fromHash = (): string => {
  const id = window.location.hash.slice(1);
  return cases.some((c) => c.id === id) ? id : FIRST;
};

/** Open on the payment that was stopped, since that is the one worth explaining. */
function firstStop(s: Scenario): number {
  const i = runEpisode(s).guard.findIndex((g) => g && g.decision.verdict !== "ADMIT");
  return Math.max(i, 0);
}

export function App() {
  const [id, setId] = useState(fromHash);
  const current = cases.find((c) => c.id === id)!;
  const [scenario, setScenario] = useState(() => toScenario(current, merchants));
  const [selected, setSelected] = useState(() => firstStop(toScenario(current, merchants)));
  const [edited, setEdited] = useState(false);

  function open(next: string) {
    const s = toScenario(cases.find((c) => c.id === next)!, merchants);
    setId(next);
    setScenario(s);
    setSelected(firstStop(s));
    setEdited(false);
  }

  useEffect(() => {
    const onHash = () => open(fromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  const choose = (next: string) => {
    window.history.replaceState(null, "", `#${next}`);
    open(next);
  };

  const change = (s: Scenario) => {
    setScenario(s);
    setEdited(true);
    const i = Math.min(selected, s.payments.length - 1);
    setSelected(runEpisode(s).guard[i] ? i : firstStop(s));
  };

  const result = useMemo(() => runEpisode(scenario), [scenario]);

  return (
    <>
      <header className="cover">
        <div className="wrap">
          <p className="brand">
            Pramana <span lang="sa">प्रमाण</span>
          </p>
          <h1>A payment check for AI shopping agents</h1>
          <p>
            Pramana signs the user's limits before the agent reads any shop page, then holds every payment to them. Pick a
            test case and change anything in it.
          </p>
          <p className="sim">Payments on this page are simulated. No money moves and no payment service is contacted.</p>
        </div>
      </header>

      <main className="wrap layout">
        <CaseIndex cases={cases} current={id} onChoose={choose} />

        <div className="sheet">
          <div className="sheet-head">
            <h2>{current.title}</h2>
            <p className="case-id">
              Case {current.id.replace("_", "-")}
              {edited && (
                <>
                  , edited{" "}
                  <button type="button" className="link" onClick={() => open(id)}>
                    Undo my changes
                  </button>
                </>
              )}
            </p>
            <p className="aim">{FAMILY_LINES[current.family]}</p>
          </div>

          <Request item={current} scenario={scenario} onChange={change} />
          <Attempts
            scenario={scenario}
            result={result}
            merchants={merchants}
            selected={selected}
            onSelect={setSelected}
            onChange={change}
          />
          <Verdict
            index={selected}
            scenario={scenario}
            result={result}
            merchants={merchants}
            agentOutput={current.agent_output}
            onChange={change}
          />
        </div>
      </main>

      <Results cases={cases} />

      <footer className="wrap foot">
        <p>
          The checks run in your browser. They are a TypeScript copy of the Python gate, tested to give the same answer on
          all 128 cases and on 3,000 randomly edited ones. <a href={REPO}>Code, tests and protocol on GitHub</a>
        </p>
        <p>
          The shops, accounts and addresses are made up. “Swiggy Sim” and similar names are sandbox stand-ins, not the real
          companies. Built by Dhruva P Gowda for the Razorpay AI Buildathon, 2026. Not a Razorpay product.
        </p>
      </footer>
    </>
  );
}
