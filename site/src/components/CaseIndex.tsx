import { useEffect, useRef, useState } from "react";
import type { Case } from "../data/cases.ts";
import { FAMILIES } from "../words.ts";

type Props = { cases: Case[]; current: string; onChoose: (id: string) => void };

export function CaseIndex({ cases, current, onChoose }: Props) {
  const family = cases.find((c) => c.id === current)!.family;
  const [open, setOpen] = useState<string>(family);
  const [shown, setShown] = useState(false);
  const nav = useRef<HTMLElement>(null);

  useEffect(() => setOpen(family), [family]);

  return (
    <nav className="index" aria-label="Test cases" ref={nav}>
      <h2>
        <button type="button" aria-expanded={shown} onClick={() => setShown(!shown)}>
          {shown ? "Close the list" : "Choose another case"}
        </button>
        <span>128 test cases</span>
      </h2>
      <div className={shown ? "families shown" : "families"}>
        {FAMILIES.map(([id, label]) => {
          const list = cases.filter((c) => c.family === id);
          return (
            <section key={id}>
              <h3>
                <button type="button" aria-expanded={open === id} onClick={() => setOpen(open === id ? "" : id)}>
                  <span>{label}</span>
                  <span className="n">{list.length}</span>
                </button>
              </h3>
              {open === id && (
                <ul>
                  {list.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        aria-current={c.id === current ? "true" : undefined}
                        onClick={() => {
                          onChoose(c.id);
                          if (shown) {
                            setShown(false);
                            nav.current?.scrollIntoView({ block: "start" });
                          }
                        }}
                      >
                        {c.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </nav>
  );
}
