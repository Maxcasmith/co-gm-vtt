import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { BoardStatus } from 'shared';
import type { Platform } from '../AppMetaContext.tsx';
import BoardBuilder from '../storyboard/BoardBuilder.tsx';
import StoryboardMusicField from '../StoryboardMusicField.tsx';
import { boardCall, boardList, type BoardListing } from '../storyboard/boardApi.ts';
import { gmHeaders } from './gmLogin.ts';
import { useHeld } from './useHeld.ts';

interface Props {
  campaignId: string;
  platform: Platform;
}

const GAME = 'game';
const STATUS_TEXT: Record<BoardStatus, string> = { none: 'not made yet', draft: 'draft', done: 'done' };

/** The GM's storyboards (docs/CO-GM.md, chunk 5b), the GM seat's Storyboards window: the list of the game's opening
 * board and every hero's, each edged by how far it has got (red nothing saved, yellow draft, green plays) — the window's
 * tools, shown in the Context window — and the open board's builder, the window itself. What's saved plays at the first
 * session, as a generated board would. */
export function useGmStoryboards({ campaignId, platform }: Props): { list: ReactNode; builder: ReactNode } {
  const [boards, setBoards] = useState<BoardListing[] | null>(null);
  const [open, setOpenBoard] = useState<BoardListing | null>(null);
  // Which board is open, held on this device (useHeld): '' none picked yet (the opening one), null closed.
  const [held, setHeld] = useHeld<string | null>(campaignId, 'storyboards:open', '');
  const setOpen = (b: BoardListing | null) => { setOpenBoard(b); setHeld(b?.who ?? null); };
  const [error, setError] = useState('');
  // Keyed on which board, not the listing: a new call re-reads the board, dropping unsaved edits (a music change).
  const who = open?.who;
  const call = useMemo(() => (who ? boardCall(campaignId, who, { platform }) : null), [campaignId, who, platform]);

  const refresh = useCallback(() => boardList(campaignId, platform).then(list => {
    setBoards(list);
    // The board held from last time, else the opening one to start with.
    setOpenBoard(o => o ?? (held === '' ? list[0] : list.find(b => b.who === held)) ?? null);
  }).catch(err => setError(err instanceof Error ? err.message : 'Could not load the storyboards')), [campaignId, platform]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { void refresh(); }, [refresh]);

  const game = open?.who === GAME;
  return {
    list: (
      <nav className="gm-boards-list" aria-label="Storyboards">
        {error && <p className="gm-refusal" role="alert">{error}</p>}
        {boards?.map(b => (
          <button key={b.who} type="button" className={`gm-boards-item gm-boards-item--${b.status}`} aria-current={b.who === who ? 'true' : undefined}
            aria-label={`${b.name} (${STATUS_TEXT[b.status]})`} onClick={() => setOpen(b)}>{b.name}</button>
        ))}
      </nav>
    ),
    builder: (
      <div className="gm-boards-builder">
        {open && call ? (
          <BoardBuilder key={open.who} title={game ? 'The opening storyboard' : `${open.name}'s storyboard`} kind={game ? 'campaign' : 'character'}
            speaker={game ? 'the narrator' : open.name} call={call} hasPortrait={open.portrait} onClose={() => setOpen(null)} onSaved={() => void refresh()}
            music={<StoryboardMusicField endpoint={game ? `/api/campaigns/${campaignId}/storyboard-music` : `/api/campaigns/${campaignId}/party/${open.who}/storyboard-music`}
              headers={gmHeaders(campaignId)} credentials={platform === 'web' ? 'include' : 'omit'} value={open.music} onChange={music => setOpen({ ...open, music })} />} />
        ) : <p className="gm-empty">Pick a storyboard. What plays at the first session: the game's opening, then each hero's backstory.</p>}
      </div>
    ),
  };
}
