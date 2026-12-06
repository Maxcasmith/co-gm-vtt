/** A purse as a score (docs/CO-GM.md, Encounter Design): its budget, what's spent and what's left — going over shown,
 * never stopped. Threat points, the currency full-AI rooms are bought in. */
export default function PurseBar({ label, budget, spent }: { label: string; budget: number; spent: number }) {
  const left = budget - spent;
  return (
    <p className="gm-boss-score" role="status" aria-label={label}>
      <span>{`${label}: ${budget}`}</span>
      <span>{`Spent ${spent}`}</span>
      {left >= 0 ? <span>{`Left ${left}`}</span> : <span className="gm-boss-over">{`Over by ${-left}`}</span>}
    </p>
  );
}
