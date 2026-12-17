import { useState } from 'react';

interface Props { label: string; value: number; min: number; max: number; disabled?: boolean; onChange: (n: number) => void }

/** A whole number typed freely: half-typed text ("", "-") stays in the box and only a number in range is passed on;
 * leaving the box shows the number it holds. */
export default function NumberField({ label, value, min, max, disabled, onChange }: Props) {
  const [text, setText] = useState<string | null>(null);
  const type = (t: string) => {
    const n = Number(t), good = !!t.trim() && Number.isInteger(n) && n >= min && n <= max;
    setText(good && String(n) === t ? null : t); // a finished number shows the value itself, so a change from outside shows too
    if (good && n !== value) onChange(n);
  };
  return (
    <input type="number" step={1} min={min} max={max} disabled={disabled} className="modal-input gm-pick-count" aria-label={label}
      value={text ?? value} onChange={e => type(e.target.value)} onBlur={() => setText(null)} />
  );
}
