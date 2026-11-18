import type { ReactNode } from 'react';

/** Short "how this page works" note shown at the top of a character-creation page. */
export default function HelpBlock({ title, children }: { title: string; children: ReactNode }) {
  return (
    <aside className="cc-help">
      <p className="cc-help-title">{title}</p>
      {children}
    </aside>
  );
}

/** One paragraph per string. */
export const HelpText = ({ lines }: { lines: string[] }) => <>{lines.map(l => <p key={l} className="cc-help-text">{l}</p>)}</>;
