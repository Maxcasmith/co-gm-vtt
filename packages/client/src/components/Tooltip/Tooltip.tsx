import { useEffect, useLayoutEffect, useRef, useState, type ElementType, type HTMLAttributes } from "react";
import { createPortal } from "react-dom";
import "./Tooltip.css";

interface Props extends HTMLAttributes<HTMLElement> {
  /** The explanation; "\n" starts a new line. */
  text: string;
  /** The element the trigger renders as (a "button" gets type="button"). */
  as?: ElementType;
}

const GAP = 8;
const EDGE = 8;

/**
 * Hover tooltip drawn in a portal on document.body at a fixed spot beside its trigger, so no scroll container, overflow
 * clip or sidebar can cut it off. Sits above the trigger (below if there's no room) and stays inside the window.
 */
export function Tooltip({ text, as: Tag = "span", className = "", children, ...rest }: Props) {
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  const pop = useRef<HTMLDivElement>(null);
  // First line is the title when there is more than one; the rest is the explanation.
  const [title, ...rest_] = text.includes("\n") ? text.split("\n") : [undefined, text];
  const body = rest_.join("\n").replace(/^\n+/, "");

  useLayoutEffect(() => {
    const el = pop.current;
    if (!anchor || !el) return;
    const { width, height } = el.getBoundingClientRect();
    const above = anchor.top - height - GAP >= EDGE;
    el.style.top = `${above ? anchor.top - height - GAP : anchor.bottom + GAP}px`;
    el.style.left = `${Math.max(EDGE, Math.min(anchor.left + anchor.width / 2 - width / 2, window.innerWidth - width - EDGE))}px`;
    el.style.visibility = "visible";
  }, [anchor]);

  // The page scrolls under a still pointer; close rather than float away from the trigger.
  useEffect(() => {
    if (!anchor) return;
    const close = () => setAnchor(null);
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => { window.removeEventListener("scroll", close, true); window.removeEventListener("resize", close); };
  }, [anchor]);

  return (
    <Tag
      {...(Tag === "button" ? { type: "button" } : {})}
      {...rest}
      className={`tooltip-trigger ${className}`}
      onMouseEnter={(e: React.MouseEvent<HTMLElement>) => setAnchor(e.currentTarget.getBoundingClientRect())}
      onMouseLeave={() => setAnchor(null)}
    >
      {children}
      {anchor && createPortal(<div ref={pop} className="tooltip-pop" role="tooltip">
          {title && <strong className="tooltip-title">{title}</strong>}
          {body}
        </div>, document.body)}
    </Tag>
  );
}
