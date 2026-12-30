import { useEffect, useState } from "react";

type Props = { paise: number; label: string; max?: number; onChange: (paise: number) => void };

/** Rupee input. Keeps what was typed while it is not yet a number, and holds integer paise. */
export function Rupees({ paise, label, max = 100_000, onChange }: Props) {
  const [text, setText] = useState(String(paise / 100));
  useEffect(() => setText((t) => (Math.round(Number(t) * 100) === paise && t !== "" ? t : String(paise / 100))), [paise]);
  return (
    <span className="rupees">
      <span aria-hidden="true">₹</span>
      <input
        inputMode="decimal"
        aria-label={`${label}, in rupees`}
        value={text}
        style={{ width: `${Math.max(2, text.length) + 0.8}ch` }}
        onChange={(e) => {
          const t = e.target.value;
          if (!/^\d{0,7}(\.\d{0,2})?$/.test(t)) return;
          setText(t);
          if (t !== "" && t !== ".") onChange(Math.round(Math.min(Number(t), max) * 100));
        }}
        onBlur={() => setText(String(paise / 100))}
      />
    </span>
  );
}
