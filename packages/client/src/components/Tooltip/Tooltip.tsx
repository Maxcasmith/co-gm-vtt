import { useEffect, useId, useLayoutEffect, useRef, useState, type ComponentPropsWithoutRef, type ElementType, type FocusEvent, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import "./Tooltip.css";

type OwnProps<T extends ElementType> = {
  /** Plain explanation; with more than one line, the first is drawn as a title. Empty or undefined shows no tooltip. */
  text?: string | undefined;
  /** Rich content instead of text (a roll breakdown). */
  content?: ReactNode;
  /** Shown above the trigger for a moment after a click ("✓ Copied"). */
  clickText?: string;
  /** Preferred side; it flips when there's no room. */
  placement?: "above" | "below"; // keyboard focus only — hover places it at the pointer
  /** The element or component the trigger renders as — "span" by default, "div", "button", Button… */
  as?: T;
  className?: string;
  children?: ReactNode;
};

export type TooltipProps<T extends ElementType = "span"> = OwnProps<T> & Omit<ComponentPropsWithoutRef<T>, keyof OwnProps<T> | "title">;

const GAP = 8;
const EDGE = 8;
/** Opened by the pointer, the pop sits this far up and right of it (below-right when there's no room above). */
const POINTER_OFFSET = 12;
/** Clearance for the cursor's own height when the pop has to go below the pointer. */
const CURSOR_HEIGHT = 16;

/** How long the pointer must rest on a trigger before its tooltip shows. */
const HOLD_MS = 500;
const CLICK_TEXT_MS = 2000;

/** Pointer events an inner trigger has already claimed, so the triggers around it stand down. */
const claimed = new WeakSet<Event>();

/** Only one tooltip shows at a time — a nested trigger (a badge on a card) takes over from its parent. */
let closeOpen: (() => void) | null = null;

/**
 * The app's one tooltip. Drawn in a portal on document.body at a fixed spot beside its trigger, so no scroll container,
 * overflow clip or sidebar can cut it off. On hover it opens just up and right of where the pointer rests; on keyboard
 * focus it sits above the trigger (below if there's no room, or `placement="below"`). Either way it stays inside the window.
 *
 * Wrap a trigger with no children of its own (an <img>, an <input>) instead of passing it as `as`.
 */
export function Tooltip<T extends ElementType = "span">({ text, content, clickText, placement = "above", as, className = "", children, ...rest }: TooltipProps<T>) {
  const Tag: ElementType = as ?? "span";
  const [anchor, setAnchor] = useState<DOMRect | null>(null);
  // Closing fades out first: `shown` drops at once, `anchor` (the mounted pop) clears when the fade ends.
  const [shown, setShown] = useState(false);
  const [clicked, setClicked] = useState(false);
  const close = () => setShown(false);
  const pop = useRef<HTMLDivElement>(null);
  const id = useId();
  const has = !!(content ?? text);
  const hold = useRef<number | undefined>(undefined);
  // Hover opens at the pointer; keyboard focus (no pointer) centres on the trigger instead.
  const atPointer = useRef(false);
  useEffect(() => () => window.clearTimeout(hold.current), []);

  useLayoutEffect(() => {
    const el = pop.current;
    if (!anchor || !el) return;
    const { width, height } = el.getBoundingClientRect();
    if (atPointer.current) {
      const { x, y } = anchor;
      const above = y - POINTER_OFFSET - height >= EDGE;
      el.style.top = `${above ? y - POINTER_OFFSET - height : Math.min(y + CURSOR_HEIGHT + POINTER_OFFSET / 2, window.innerHeight - height - EDGE)}px`;
      const right = x + POINTER_OFFSET;
      el.style.left = `${Math.max(EDGE, right + width <= window.innerWidth - EDGE ? right : x - POINTER_OFFSET - width)}px`;
      el.style.visibility = "visible";
      return;
    }
    const fitsAbove = anchor.top - height - GAP >= EDGE;
    const fitsBelow = anchor.bottom + height + GAP <= window.innerHeight - EDGE;
    const above = placement === "above" ? fitsAbove || !fitsBelow : !fitsBelow && fitsAbove;
    el.style.top = `${above ? anchor.top - height - GAP : anchor.bottom + GAP}px`;
    el.style.left = `${Math.max(EDGE, Math.min(anchor.left + anchor.width / 2 - width / 2, window.innerWidth - width - EDGE))}px`;
    el.style.visibility = "visible";
  }, [anchor, placement]);

  // The page scrolls under a still pointer; close rather than float away from the trigger.
  useEffect(() => {
    if (!anchor) return;
    const mine = closeOpen;
    window.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
      if (closeOpen === mine) closeOpen = null;
    };
  }, [anchor]);

  const lines = text?.split("\n") ?? [];
  const title = !content && lines.length > 1 ? lines[0] : undefined;
  const body = clicked ? clickText : content ?? (title ? lines.slice(1).join("\n").replace(/^\n+/, "") : text);
  const props = rest as Record<string, unknown> & {
    onMouseEnter?: (e: MouseEvent<HTMLElement>) => void; onMouseLeave?: (e: MouseEvent<HTMLElement>) => void;
    onFocus?: (e: FocusEvent<HTMLElement>) => void; onBlur?: (e: FocusEvent<HTMLElement>) => void;
    disabled?: boolean; "aria-describedby"?: string;
  };
  const open = (el: HTMLElement, point?: { x: number; y: number }, byClick = false) => {
    if (!has && !byClick) return;
    closeOpen?.();
    closeOpen = close;
    setClicked(byClick);
    setShown(true);
    atPointer.current = !!point;
    setAnchor(point ? new DOMRect(point.x, point.y, 0, 0) : el.getBoundingClientRect());
  };
  // Wait for the pointer to stop: every move restarts the clock. An inner trigger claims the event so this one waits it out.
  const rest_ = (e: MouseEvent<HTMLElement>) => {
    window.clearTimeout(hold.current);
    if (!has || claimed.has(e.nativeEvent)) return;
    claimed.add(e.nativeEvent);
    const el = e.currentTarget;
    const point = { x: e.clientX, y: e.clientY }; // where the pointer came to rest
    hold.current = window.setTimeout(() => open(el, point), HOLD_MS);
  };
  const confirmClick = (e: MouseEvent<HTMLElement>) => {
    (props.onClick as ((e: MouseEvent<HTMLElement>) => void) | undefined)?.(e);
    if (!clickText) return;
    window.clearTimeout(hold.current);
    open(e.currentTarget, undefined, true);
    hold.current = window.setTimeout(close, CLICK_TEXT_MS);
  };
  const handlers = {
    ...(clickText ? { onClick: confirmClick } : {}),
    onMouseEnter: (e: MouseEvent<HTMLElement>) => { props.onMouseEnter?.(e); rest_(e); },
    onMouseMove: (e: MouseEvent<HTMLElement>) => { (props.onMouseMove as ((e: MouseEvent<HTMLElement>) => void) | undefined)?.(e); if (!shown) rest_(e); },
    onMouseLeave: (e: MouseEvent<HTMLElement>) => { props.onMouseLeave?.(e); window.clearTimeout(hold.current); close(); },
    onFocus: (e: FocusEvent<HTMLElement>) => { props.onFocus?.(e); if (e.currentTarget.matches(":focus-visible") || e.target.matches(":focus-visible")) open(e.currentTarget); },
    onBlur: (e: FocusEvent<HTMLElement>) => { props.onBlur?.(e); window.clearTimeout(hold.current); close(); },
  };
  const describedBy = has ? [props["aria-describedby"], id].filter(Boolean).join(" ") : props["aria-describedby"];
  const extras = (
    <>
      {has && <span id={id} className="tooltip-sr">{content ? undefined : text}</span>}
      {anchor && createPortal(
        <div ref={pop} className={`tooltip-pop${shown ? "" : " tooltip-pop--out"}`} role={clicked ? "status" : "tooltip"}
          onAnimationEnd={() => { if (!shown) setAnchor(null); }}>
          {title && !clicked &&<strong className="tooltip-title">{title}</strong>}
          {body}
        </div>,
        document.body,
      )}
    </>
  );

  // A bare wrapper with nothing to say (an optional title left unset) adds no element at all.
  if (!has && !as && !className && Object.keys(rest).length === 0) return <>{children}</>;

  // A disabled control fires no pointer events, so its tooltip (often the reason it's disabled) hangs off a wrapper.
  if (props.disabled && has) {
    return (
      <span className="tooltip-trigger tooltip-trigger--wrap" {...handlers} aria-describedby={describedBy}>
        <Tag {...rest} className={className || undefined}>{children}</Tag>
        {extras}
      </span>
    );
  }
  return (
    <Tag
      {...(Tag === "button" ? { type: "button" } : {})}
      {...rest}
      {...handlers}
      aria-describedby={describedBy}
      className={`${has ? "tooltip-trigger " : ""}${className}`.trim() || undefined}
    >
      {children}
      {extras}
    </Tag>
  );
}
