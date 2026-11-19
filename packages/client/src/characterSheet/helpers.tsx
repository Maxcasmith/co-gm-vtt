import { Tooltip } from "../components/Tooltip/Tooltip.tsx";
export const API = `http://${window.location.hostname}:3001`;

export function modNum(score: number) {
  return Math.floor((score - 10) / 2);
}
export function mod(score: number): string {
  const m = modNum(score);
  return m >= 0 ? `+${m}` : `${m}`;
}

export function ActionCostDot({
  cost,
}: {
  cost: "action" | "bonusAction" | "reaction" | null;
}) {
  if (!cost) return null;
  const label =
    cost === "action"
      ? "Action"
      : cost === "bonusAction"
        ? "Bonus Action"
        : "Reaction";
  return (
    <Tooltip as="span" text={label} className={`sheet-cost-dot sheet-cost-dot--${cost}`} />
  );
}
