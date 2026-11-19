import type { ReactNode } from "react";
// Same drawing language and fill classes as ClassIcon (ci-fill / ci-tone / ci-solid / ci-hole, outlined in currentColor).
import "../ClassIcon/ClassIcon.css";

const ICONS: Record<string, ReactNode> = {
  Aasimar: (
    <>
      <ellipse cx="24" cy="7.5" rx="8.5" ry="2.8" strokeWidth="2.2" />
      <path className="ci-fill" d="M23 17 C17 11.5 9 10 2.5 13 C5 15.5 7.5 17 9.5 18.5 C6 19.5 3.5 22 2.5 25.5 C7 24.8 10.5 25.2 12.8 26.5 C10.5 29 9.5 32.5 10 36.5 C15.5 32.5 20.5 27.5 23 22.5 Z" />
      <path className="ci-fill" d="M25 17 C31 11.5 39 10 45.5 13 C43 15.5 40.5 17 38.5 18.5 C42 19.5 44.5 22 45.5 25.5 C41 24.8 37.5 25.2 35.2 26.5 C37.5 29 38.5 32.5 38 36.5 C32.5 32.5 27.5 27.5 25 22.5 Z" />
      <path d="M9.5 18.5 C14 18.5 18.5 19.5 22 21 M12.8 26.5 C16.5 25 19.5 23.5 22.5 22 M38.5 18.5 C34 18.5 29.5 19.5 26 21 M35.2 26.5 C31.5 25 28.5 23.5 25.5 22" strokeWidth="1" />
      <path className="ci-solid" d="M24 26 L26 31 L31 33 L26 35 L24 40 L22 35 L17 33 L22 31 Z" />
    </>
  ),
  Dragonborn: (
    // Sigil: a dragon's wing.
    <>
      <path className="ci-fill" d="M5 44 L20 5 C29 6 38 7.5 46 10.5 C42.5 13.5 41 17 41 21.5 C37.5 20 34 20.5 31.5 22.5 C33.5 27 34 31.5 32 36.5 C28 34.5 23.5 34.5 20 36.5 C18 40.5 12.5 43.5 5 44 Z" />
      <path d="M20 5 L41 21.5 M20 5 L31.5 22.5 M20 5 L32 36.5 M20 5 L20 36.5" strokeWidth="1.2" />
      <path className="ci-tone" d="M20 5 L5 44 L8 43.2 L21.8 8 Z" />
      <path className="ci-solid" d="M20 5 C17.5 2.5 14.5 2 12 3.2 C15 3.7 17 5 18.2 7.2 Z" />
    </>
  ),
  Dwarf: (
    <>
      <path className="ci-tone" d="M10 21 C10 11.5 16 5.5 24 5.5 C32 5.5 38 11.5 38 21 Z" />
      <rect className="ci-tone" x="8.5" y="19.5" width="31" height="4" rx="1.5" />
      <path d="M24 5.5 V19.5" strokeWidth="1.2" />
      <path className="ci-fill" d="M11.5 23.5 C11.5 34 17 41.5 24 45 C31 41.5 36.5 34 36.5 23.5 C33 27.5 29 29 24 29 C19 29 15 27.5 11.5 23.5 Z" />
      <rect className="ci-solid" x="22.5" y="23.5" width="3" height="7" rx="1" />
      <path d="M18 31 C19 35 20 38 21.5 41 M30 31 C29 35 28 38 26.5 41 M24 33 V43" strokeWidth="1.1" />
    </>
  ),
  Elf: (
    <>
      <path className="ci-tone" d="M15 20 C11 17 6.5 12.5 2.5 7.5 C3.8 14 7.5 21.5 14.6 26 Z" />
      <path className="ci-tone" d="M33 20 C37 17 41.5 12.5 45.5 7.5 C44.2 14 40.5 21.5 33.4 26 Z" />
      <path className="ci-fill" d="M14 18 C14 10 18.5 6 24 6 C29.5 6 34 10 34 18 C34 30 30 40 24 42.5 C18 40 14 30 14 18 Z" />
      <path className="ci-tone" d="M14 18 C14 10 18.5 6 24 6 C29.5 6 34 10 34 18 C31 13.5 27.5 11.5 24 11.5 C20.5 11.5 17 13.5 14 18 Z" />
      <path className="ci-solid" d="M17.5 22.5 C19 20.8 21 20.8 22.2 22.2 C20.6 23.4 19 23.5 17.5 22.5 Z M30.5 22.5 C29 20.8 27 20.8 25.8 22.2 C27.4 23.4 29 23.5 30.5 22.5 Z" />
      <path d="M24 24.5 V29.5 L22.8 30.5 M21.5 34.5 C23 35.5 25 35.5 26.5 34.5" strokeWidth="1.1" />
    </>
  ),
  Gnome: (
    // Sigil: an owl.
    <>
      <path className="ci-tone" d="M14.5 13.5 L11.5 4.5 L19.5 10.5 Z M33.5 13.5 L36.5 4.5 L28.5 10.5 Z" />
      <path className="ci-fill" d="M24 9 C31 9 36 14 36 22 C36 32 31 40 24 42 C17 40 12 32 12 22 C12 14 17 9 24 9 Z" />
      <circle className="ci-tone" cx="19" cy="19.5" r="5.5" />
      <circle className="ci-tone" cx="29" cy="19.5" r="5.5" />
      <circle className="ci-solid" cx="19" cy="19.5" r="2.2" />
      <circle className="ci-solid" cx="29" cy="19.5" r="2.2" />
      <path className="ci-solid" d="M24 23 L26 26 L24 29.5 L22 26 Z" />
      <path d="M15.5 28 C16.5 33.5 19 37 22 39 M32.5 28 C31.5 33.5 29 37 26 39 M20.5 42 V45 M27.5 42 V45" strokeWidth="1.1" />
    </>
  ),
  Goliath: (
    // Sigil: a mountain goat's head.
    <>
      <path className="ci-tone" d="M20.5 15.5 C17 10 12.5 6 6 3.5 C10 7 13.5 11.5 16.5 17.5 Z" />
      <path className="ci-tone" d="M27.5 15.5 C31 10 35.5 6 42 3.5 C38 7 34.5 11.5 31.5 17.5 Z" />
      <path className="ci-tone" d="M17.5 20 L9 22 C11 24.2 14 24.8 17.8 23.6 Z M30.5 20 L39 22 C37 24.2 34 24.8 30.2 23.6 Z" />
      <path className="ci-fill" d="M24 14 C28 14 31 17 31 22 C31 28 28 35 26 40 C25.3 41.5 22.7 41.5 22 40 C20 35 17 28 17 22 C17 17 20 14 24 14 Z" />
      <path className="ci-tone" d="M22.3 40.5 L24 46.5 L25.7 40.5 C24.6 41.4 23.4 41.4 22.3 40.5 Z" />
      <path d="M19.8 22.5 L22.2 23.4 M28.2 22.5 L25.8 23.4 M22.5 36.5 C23.5 37.5 24.5 37.5 25.5 36.5" strokeWidth="1.4" />
    </>
  ),
  Halfling: (
    <>
      <path className="ci-fill" d="M17 45 C11.5 45 9 40.5 10 34 C11 27 13 21 16 17 C18.5 14 23 13 27 14.5 C31.5 16 33.5 20 33 25 C32.5 30 30 33 28 38 C26 43 22.5 45 17 45 Z" />
      <ellipse className="ci-tone" cx="15" cy="10.5" rx="3.6" ry="4.2" />
      <ellipse className="ci-tone" cx="22" cy="7.5" rx="3" ry="3.4" />
      <ellipse className="ci-tone" cx="28" cy="8" rx="2.6" ry="3" />
      <ellipse className="ci-tone" cx="33" cy="10.5" rx="2.3" ry="2.6" />
      <ellipse className="ci-tone" cx="37" cy="14.5" rx="2" ry="2.3" />
      <path d="M17 24 C18 22 20 21.5 21.5 22.5 M14.5 31 C16 29.5 18 29.5 19 31" strokeWidth="1" />
    </>
  ),
  Human: (
    // Sigil: a crown.
    <>
      <path className="ci-fill" d="M9 30 L7 14 L15.5 22 L24 9 L32.5 22 L41 14 L39 30 Z" />
      <rect className="ci-tone" x="8.5" y="30" width="31" height="7" rx="1" />
      <circle className="ci-solid" cx="7" cy="14" r="2.2" />
      <circle className="ci-solid" cx="24" cy="9" r="2.4" />
      <circle className="ci-solid" cx="41" cy="14" r="2.2" />
      <path className="ci-hole" d="M24 31.3 L26 33.5 L24 35.7 L22 33.5 Z" />
      <circle className="ci-hole" cx="15.5" cy="33.5" r="1.4" />
      <circle className="ci-hole" cx="32.5" cy="33.5" r="1.4" />
    </>
  ),
  Orc: (
    <>
      <path className="ci-fill" d="M10 15 C10 8.5 16 5 24 5 C32 5 38 8.5 38 15 C38 30 33 42 24 42 C15 42 10 30 10 15 Z" />
      <path className="ci-tone" d="M12.5 16.5 C16 14 20 14 23 16.5 L22 19 C19 17.5 16 17.5 13.5 19 Z M35.5 16.5 C32 14 28 14 25 16.5 L26 19 C29 17.5 32 17.5 34.5 19 Z" />
      <path className="ci-solid" d="M15.5 21 L21 21.5 L17 23.5 Z M32.5 21 L27 21.5 L31 23.5 Z" />
      <path d="M22.5 25 L21.5 28.5 H26.5 L25.5 25" strokeWidth="1.2" />
      <path d="M15.5 33.5 C20.5 36 27.5 36 32.5 33.5" />
      <path className="ci-tone" d="M16.5 34.2 L15 25 L19.8 33.4 C18.6 33.9 17.5 34.2 16.5 34.2 Z" />
      <path className="ci-tone" d="M31.5 34.2 L33 25 L28.2 33.4 C29.4 33.9 30.5 34.2 31.5 34.2 Z" />
    </>
  ),
  Tiefling: (
    // Sigil: a horned skull.
    <>
      <path className="ci-tone" d="M15 15 C9.5 13 6 8 7.5 2.5 C9.5 6.5 12.5 9 17.5 10.8 Z" />
      <path className="ci-tone" d="M33 15 C38.5 13 42 8 40.5 2.5 C38.5 6.5 35.5 9 30.5 10.8 Z" />
      <path className="ci-fill" d="M24 9 C31.5 9 36 14.5 36 21 C36 25.5 34 28.5 31.5 30 V35 C31.5 36.5 30.5 37.5 29 37.5 H19 C17.5 37.5 16.5 36.5 16.5 35 V30 C14 28.5 12 25.5 12 21 C12 14.5 16.5 9 24 9 Z" />
      <path className="ci-solid" d="M17.5 21.5 C17.5 18.5 22.5 18.5 22.5 22 C22.5 24.5 18.8 25.2 17.5 21.5 Z M30.5 21.5 C30.5 18.5 25.5 18.5 25.5 22 C25.5 24.5 29.2 25.2 30.5 21.5 Z" />
      <path className="ci-solid" d="M24 25.5 L22.5 29 H25.5 Z" />
      <path d="M16.5 32.5 H31.5 M20.5 32.5 V37.5 M24 32.5 V37.5 M27.5 32.5 V37.5" strokeWidth="1.1" />
    </>
  ),
};

/** The species' emblem, or nothing for one without (homebrew). Drawn like ClassIcon. */
export function SpeciesIcon({ species, className }: { species: string; className?: string }) {
  const icon = ICONS[species];
  if (!icon) return null;
  return (
    <svg className={`class-icon${className ? ` ${className}` : ""}`} viewBox="0 0 48 48" fill="none" stroke="currentColor"
      strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {icon}
    </svg>
  );
}
