import type { ReactNode } from "react";
import "./ClassIcon.css";

// One emblem per class on a 48×48 grid, drawn in currentColor: an outline on every shape, with three fill weights —
// ci-fill (the body, faint), ci-tone (wood, grips, accents) and ci-solid (small solid details). ci-hole punches the
// background colour back in. Colour it with `color` on the icon or a parent.

const GEAR = "M20.7 10.6 L21.2 5.7 L26.8 5.7 L27.3 10.6 L31.2 12.2 L35 9.1 L38.9 13 L35.8 16.8 L37.4 20.7 L42.3 21.2 L42.3 26.8 L37.4 27.3 L35.8 31.2 L38.9 35 L35 38.9 L31.2 35.8 L27.3 37.4 L26.8 42.3 L21.2 42.3 L20.7 37.4 L16.8 35.8 L13 38.9 L9.1 35 L12.2 31.2 L10.6 27.3 L5.7 26.8 L5.7 21.2 L10.6 20.7 L12.2 16.8 L9.1 13 L13 9.1 L16.8 12.2 Z";
const SUN = "M24 5 L26.8 13.4 L33.5 7.5 L31.8 16.2 L40.5 14.5 L34.6 21.2 L43 24 L34.6 26.8 L40.5 33.5 L31.8 31.8 L33.5 40.5 L26.8 34.6 L24 43 L21.2 34.6 L14.5 40.5 L16.2 31.8 L7.5 33.5 L13.4 26.8 L5 24 L13.4 21.2 L7.5 14.5 L16.2 16.2 L14.5 7.5 L21.2 13.4 Z";

/** An upright sword, point up, centred on x=24 — the Fighter crosses two. */
const SWORD = (
  <>
    <path className="ci-fill" d="M24 3 L26.5 8 V30 H21.5 V8 Z" />
    <path d="M24 9 V28" />
    <rect className="ci-tone" x="16" y="30" width="16" height="3" rx="1.5" />
    <rect className="ci-tone" x="22.5" y="33" width="3" height="8" rx="1" />
    <circle className="ci-solid" cx="24" cy="43" r="2.2" />
  </>
);

const ICONS: Record<string, ReactNode> = {
  Artificer: (
    <>
      <path className="ci-fill" d={GEAR} />
      <circle className="ci-tone" cx="24" cy="24" r="7" />
      <circle className="ci-hole" cx="24" cy="24" r="2.6" />
    </>
  ),
  Barbarian: (
    <>
      {/* Bearded blades: the upper horn level with the top of the haft, a long curved edge, a sharp lower beard. */}
      <path className="ci-fill" d="M22.6 14 C17.5 11.5 12 8.5 6.5 5 C3 13 3 28 7.5 38 C12 33.5 17 29.5 22.6 26 Z" />
      <path className="ci-fill" d="M25.4 14 C30.5 11.5 36 8.5 41.5 5 C45 13 45 28 40.5 38 C36 33.5 31 29.5 25.4 26 Z" />
      <path d="M8.5 9.5 C6.4 16.5 6.4 26 9.3 33 M39.5 9.5 C41.6 16.5 41.6 26 38.7 33" strokeWidth="1.1" />
      <rect className="ci-tone" x="22.6" y="5" width="2.8" height="37" rx="1.2" />
      <circle className="ci-solid" cx="24" cy="43.5" r="1.8" />
    </>
  ),
  Bard: (
    <g transform="rotate(32 24 24)">
      <path className="ci-tone" d="M20.5 3 H27.5 L26.6 8.5 H21.4 Z" />
      <path d="M20.6 4.8 H18.6 M20.3 7 H18.3 M27.4 4.8 H29.4 M27.7 7 H29.7" />
      <rect className="ci-tone" x="22" y="8.5" width="4" height="13" />
      <path className="ci-fill" d="M24 20 C32.5 20 35.5 27.5 35 33.5 C34.4 40.5 29.5 45 24 45 C18.5 45 13.6 40.5 13 33.5 C12.5 27.5 15.5 20 24 20 Z" />
      <circle className="ci-hole" cx="24" cy="30.5" r="3.6" />
      <path d="M20.5 39.5 H27.5" />
      <path d="M23 9 V39.5 M25 9 V39.5" strokeWidth="0.8" />
    </g>
  ),
  Cleric: (
    <>
      <path className="ci-fill" d={SUN} />
      <circle className="ci-tone" cx="24" cy="24" r="8" />
      <path d="M24 19.5 V28.5 M19.5 24 H28.5" strokeWidth="2.2" />
    </>
  ),
  Druid: (
    <>
      <path className="ci-fill" d="M24 43 C24 43 9 35.5 9 22 C9 12.5 17 6.5 24 3.5 C31 6.5 39 12.5 39 22 C39 35.5 24 43 24 43 Z" />
      <path d="M24 46 V9" />
      <path d="M24 17 L18.5 12.5 M24 17 L29.5 12.5 M24 25 L15.5 19.5 M24 25 L32.5 19.5 M24 33 L17 28 M24 33 L31 28" strokeWidth="1.2" />
    </>
  ),
  Fighter: (
    <>
      <g transform="translate(24 24) rotate(-45) scale(1.12) translate(-24 -24)">{SWORD}</g>
      <g transform="translate(24 24) rotate(45) scale(1.12) translate(-24 -24)">{SWORD}</g>
    </>
  ),
  Monk: (
    <>
      <circle className="ci-fill" cx="24" cy="24" r="19" />
      <path className="ci-tone" d="M24 5 A19 19 0 0 1 24 43 A9.5 9.5 0 0 1 24 24 A9.5 9.5 0 0 0 24 5 Z" />
      <circle className="ci-solid" cx="24" cy="14.5" r="2.6" />
      <circle className="ci-hole" cx="24" cy="33.5" r="2.6" />
    </>
  ),
  Paladin: (
    <>
      <path className="ci-fill" d="M24 4 L39 9 V22 C39 32 33 39.5 24 44 C15 39.5 9 32 9 22 V9 Z" />
      <path className="ci-tone" d="M21.5 11 H26.5 V18.5 H33 V23.5 H26.5 V37 H21.5 V23.5 H15 V18.5 H21.5 Z" />
    </>
  ),
  Ranger: (
    <>
      <path className="ci-tone" d="M13 4 C31 9 31 39 13 44 C26 37 26 11 13 4 Z" />
      <path d="M13.5 4.5 V43.5" strokeWidth="1" />
      <path d="M8 24 H39" />
      <path className="ci-solid" d="M44.5 24 L38 20.5 V27.5 Z" />
      <path className="ci-fill" d="M9 24 L5.5 20 H9.5 L13 24 L9.5 28 H5.5 Z" />
    </>
  ),
  Rogue: (
    <g transform="rotate(180 24 24)">{/* point straight down */}
      <path className="ci-fill" d="M24 2 L27.5 10 V28 H20.5 V10 Z" />
      <path d="M24 6 V27" />
      <path className="ci-tone" d="M15 28 H33 L31 31.5 H17 Z" />
      <rect className="ci-tone" x="22" y="31.5" width="4" height="9" rx="1" />
      <path d="M22 34.5 H26 M22 37.5 H26" strokeWidth="1" />
      <circle className="ci-solid" cx="24" cy="43" r="2.5" />
    </g>
  ),
  Sorcerer: (
    <>
      <path className="ci-fill" d="M24 3 C26 11 36 15 36 28 C36 37 30.5 44 24 44 C17.5 44 12 37 12 28 C12 22 15 18.5 18 16 C18 21 20 24 22.5 25 C20 18 21 9 24 3 Z" />
      <path className="ci-tone" d="M24 22 C25.5 27 30 29 30 34.5 C30 39 27.5 42 24 42 C20.5 42 18 39 18 35 C18 31.5 20 29.5 21.5 28.5 C21.5 31 22.5 32.5 24 33 C23 29.5 23 25.5 24 22 Z" />
    </>
  ),
  Warlock: (
    <>
      <path className="ci-fill" d="M3 24 C9 14 16 10 24 10 C32 10 39 14 45 24 C39 34 32 38 24 38 C16 38 9 34 3 24 Z" />
      <circle className="ci-tone" cx="24" cy="24" r="9" />
      <path className="ci-solid" d="M24 16 C26.5 20 26.5 28 24 32 C21.5 28 21.5 20 24 16 Z" />
      <path d="M24 3.5 V7 M12.5 6.5 L14.5 10 M35.5 6.5 L33.5 10 M24 41 V44.5" />
    </>
  ),
  Wizard: (
    <>
      <path className="ci-fill" d="M9 37 C15 33 17.5 22 22 12.5 C24 8 28 5 33.5 5 C30.5 7 29.5 10.5 30.5 14.5 C31.5 22.5 34.5 31 40 37 Z" />
      <ellipse className="ci-tone" cx="24" cy="38" rx="20" ry="4.5" />
      <path className="ci-tone" d="M13.5 33 C20 34.8 28 34.8 34.8 33 L36.3 36.4 C28 38.3 20 38.3 12 36.4 Z" />
      <path className="ci-solid" d="M23 17 L24.3 20.7 L28 22 L24.3 23.3 L23 27 L21.7 23.3 L18 22 L21.7 20.7 Z" />
    </>
  ),
};

/** The class's emblem, or nothing for a class without one (homebrew). */
export function ClassIcon({ cls, className }: { cls: string; className?: string }) {
  const icon = ICONS[cls];
  if (!icon) return null;
  return (
    <svg className={`class-icon${className ? ` ${className}` : ""}`} viewBox="0 0 48 48" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icon}
    </svg>
  );
}
