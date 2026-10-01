import type { ReactNode } from 'react';
// Its own styles, so it renders the same outside the create screen (home tiles, the lobby).
import '../styles/create-campaign.css';

export default function Badge({ children }: { children: ReactNode }) {
  return <span className="create-type-badge">{children}</span>;
}
