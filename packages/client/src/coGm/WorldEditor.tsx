import { LORE_SECTIONS } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Textarea } from '../components/Textarea/Textarea.tsx';
import type { Platform } from '../AppMetaContext.tsx';
import { useWorldEditor, type WorldTab } from './useWorldEditor.ts';
import WorldEntry from './WorldEntry.tsx';
import RevealPicker from './RevealPicker.tsx';

interface Props {
  campaignId: string;
  platform: Platform;
  /** The game's World Building switch (or the VDM tagged in): the AI may write entries. */
  aiOn: boolean;
  /** The game's characters, by name: who can be told an entry. */
  players: string[];
  onReveal: (key: string, players: string[]) => void;
}

const TABS: { tab: WorldTab; label: string; one: string }[] = [
  { tab: 'faction', label: 'Factions', one: 'Faction' },
  { tab: 'lore', label: 'Lore', one: '' },
];

/**
 * The World section (docs/CO-GM.md, chunk 3): factions and the lore, written by hand or with the AI, saved as the same
 * files the Planning VDM writes, each shown to the players the GM picks (their codex). People have the NPCs tab, places
 * the Settlements tab and the world map's Points of Interest.
 */
export default function WorldEditor({ campaignId, platform, aiOn, players, onReveal }: Props) {
  const w = useWorldEditor(campaignId, platform, onReveal);
  const current = TABS.find(t => t.tab === w.tab)!;
  const knownTo = (key: string) => w.codex[key as keyof typeof w.codex] ?? [];

  return (
    <section className="gm-panel gm-world" aria-label="World">
      <h2 className="gm-panel-title">World</h2>
      <div className="gm-row" role="tablist">
        {TABS.map(t => (
          <Button key={t.tab} size="sm" variant={w.tab === t.tab ? 'fill' : 'ghost'} role="tab" aria-selected={w.tab === t.tab} onClick={() => w.setTab(t.tab)}>{t.label}</Button>
        ))}
      </div>
      {w.error && <p className="gm-refusal" role="alert">{w.error}</p>}
      {w.busy && <p className="gm-hint">Working…</p>}

      {w.tab === 'lore' ? (
        w.lore && LORE_SECTIONS.map(s => (
          <div key={s} className="gm-world-lore">
            <Textarea label={s} rows={3} value={w.lore![s]} onChange={ev => w.editLore(s, ev.target.value)} />
            <div className="gm-row">
              <Button size="sm" disabled={!!w.busy} aria-label={`Save ${s}`} onClick={() => w.saveLore(s)}>Save</Button>
            </div>
            <RevealPicker players={players} known={knownTo(`lore/${s}`)} onChange={p => w.reveal(`lore/${s}`, p)} />
          </div>
        ))
      ) : (
        <>
          <Button size="sm" variant="outline" onClick={w.newEntry}>{`New ${current.one}`}</Button>
          <ul className="gm-world-list">
            {w.lists[w.tab].map(l => (
              <li key={l.slug} className="gm-row">
                <Button size="sm" variant="ghost" onClick={() => w.open(l.slug)}>{l.name}</Button>
                <Button size="sm" variant="ghost" color="danger" aria-label={`Delete ${l.name}`} onClick={() => w.remove(l.kind, l.slug)}>✕</Button>
              </li>
            ))}
          </ul>
        </>
      )}

      {w.tab !== 'lore' && <WorldEntry w={w} aiOn={aiOn} players={players} />}
    </section>
  );
}
