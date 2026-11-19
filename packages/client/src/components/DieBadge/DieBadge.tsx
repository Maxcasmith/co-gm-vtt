import type { ReactNode } from "react";
import { Tooltip } from "../Tooltip/Tooltip.tsx";
import "./DieBadge.css";

/** Outline and lighter facet per die, in a 100×100 box. A d100 draws as a d10. */
const SHAPES: Record<number, { outline: string; facet: string }> = {
  4: { outline: "50,6 95,90 5,90", facet: "50,6 95,90 50,68" },
  6: { outline: "12,12 88,12 88,88 12,88", facet: "12,12 88,12 72,28 28,28" },
  8: { outline: "50,3 95,50 50,97 5,50", facet: "50,3 95,50 5,50" },
  10: { outline: "50,3 95,42 50,97 5,42", facet: "50,3 95,42 50,60 5,42" },
  12: { outline: "50,4 95,37 78,92 22,92 5,37", facet: "50,24 74,41 65,70 35,70 26,41" },
  20: { outline: "50,3 93,27 93,73 50,97 7,73 7,27", facet: "50,3 93,73 7,73" },
};

interface Props {
  /** Shown on the die face — a roll total, a die size ("d10"). */
  value: ReactNode;
  /** Which die it looks like (4, 6, 8, 10, 12, 20; 100 draws a d10). Default d20. */
  sides?: number;
  tooltip?: string;
  /** Sizes/colours it (the die takes `color` as its fill). */
  className?: string;
}

/** A die with a value on its face, drawn as that die (the reaction prompt's d20 roll, the level-up hit die). */
export function DieBadge({ value, sides = 20, tooltip, className }: Props) {
  const shape = SHAPES[sides === 100 ? 10 : sides] ?? SHAPES[20]!;
  return (
    <Tooltip as="div" text={tooltip} className={`die-badge${className ? ` ${className}` : ""}`} data-sides={sides}>
      <svg className="die-badge-icon" viewBox="0 0 100 100" aria-hidden="true">
        <polygon points={shape.outline} />
        <polygon className="die-badge-facet" points={shape.facet} />
      </svg>
      <span className="die-badge-value">{value}</span>
    </Tooltip>
  );
}
