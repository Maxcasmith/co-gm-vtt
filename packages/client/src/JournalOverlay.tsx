import React, { Fragment, useEffect, useRef, useState } from 'react';
import type { Character, CheckRequest } from 'shared';
import { hasOriginFeat, resourceCurrent } from 'shared';
import type { ChatMessageReceivedPayload } from './events.ts';
import { on, dispatch } from './events.ts';
import { SKILLS } from './character-creation/srd.ts';
import { Button } from './components/Button/Button.tsx';
import { Pagination } from './components/Pagination/Pagination.tsx';
import SplitBlock from './SplitBlock.tsx';
import { RollTooltip } from './RollBreakdown.tsx';
import { useAutosize } from './useAutosize.ts';
import { hasVoice, isDmLine, narrate, voiceFor } from './narration.ts';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

const SAVE_STAT: Record<string, string> = {
  strength: 'STR', str: 'STR',
  dexterity: 'DEX', dex: 'DEX',
  constitution: 'CON', con: 'CON',
  intelligence: 'INT', int: 'INT',
  wisdom: 'WIS', wis: 'WIS',
  charisma: 'CHA', cha: 'CHA',
};

// Scoped to the message it came with (timestamp), not just player/skill/type — otherwise rolling
// one Investigation check marks every future Investigation-check request for that player as already
// done, since a bare player/skill/type key collides across messages.
function reqKey(timestamp: number, req: CheckRequest) { return `${timestamp}:${req.player}:${req.skill}:${req.type}`; }
function reqStat(req: CheckRequest): string {
  if (req.type === 'check') return SKILLS.find(s => s.name === req.skill)?.stat ?? req.skill.slice(0, 3).toUpperCase();
  return SAVE_STAT[req.skill.toLowerCase()] ?? req.skill.slice(0, 3).toUpperCase();
}

type LogEntry = { msg: ChatMessageReceivedPayload; index: number };
type LogSegment = { kind: 'msg'; entry: LogEntry } | { kind: 'split'; splitId: string; entries: LogEntry[] };

// Untagged messages render one by one; every message from the same split collects into a single
// segment placed where that split's first message fell.
function logSegments(messages: ChatMessageReceivedPayload[], offset = 0): LogSegment[] {
  const segments: LogSegment[] = [];
  const bySplit = new Map<string, LogEntry[]>();
  messages.forEach((msg, i) => {
    const index = offset + i;
    if (!msg.splitId) { segments.push({ kind: 'msg', entry: { msg, index } }); return; }
    const existing = bySplit.get(msg.splitId);
    if (existing) { existing.push({ msg, index }); return; }
    const entries = [{ msg, index }];
    bySplit.set(msg.splitId, entries);
    segments.push({ kind: 'split', splitId: msg.splitId, entries });
  });
  return segments;
}

interface Props {
  open: boolean;
  variant?: 'full' | 'side';
  onClose: () => void;
  character: Character;
  sessionActive: boolean;
  /** Your character is dead — you can read the log but not add to it. */
  dead?: boolean;
  /** At 0 HP — unconscious, so nothing to say until healed (the server refuses it too). */
  down?: boolean;
  dmThinking: boolean;
  /** Queued DM turns, one pip each (true once replied), and whether the table's input is locked until one lands. */
  dmTurns: { turns: boolean[]; locked: boolean };
  /** Other players in your audience currently typing — never includes you (the server skips the typer). */
  typers: string[];
  /** The live Party Groups split, if any — its block renders expanded. */
  liveSplitId?: string | undefined;
  /** A fight is on — the combat UI owns turns, so there's no scene to let play on. */
  combatActive: boolean;
}

function formatSender(name: string): React.ReactNode {
  const match = name.match(/^(.+) \(Virtual DM\)$/);
  if (!match) return name;
  return <>{match[1]} <span className="vdm-tag">(Virtual DM)</span></>;
}

function typingLabel(typers: string[]): string {
  const [first, second] = typers;
  if (typers.length === 1) return `${first} is typing`;
  if (typers.length === 2) return `${first} and ${second} are typing`;
  return `${first} + ${typers.length - 1} more people are typing`;
}

// Messages per page, newest page first — rendering a whole long session's log slowed the table down.
const PAGE_SIZE = 50;

// Heartbeat interval while typing — receivers expire a typer after 4s without one (see GamePage).
const TYPING_HEARTBEAT_MS = 2000;

export default function JournalOverlay({ open, variant = 'full', onClose, character, sessionActive, dead = false, down = false, dmThinking, dmTurns, typers, liveSplitId, combatActive }: Props) {
  const [input, setInput] = useState('');
  // A boss finale: only the PC it's asking may write — everyone else waits, and nobody while the DM narrates.
  const [cinematic, setCinematic] = useState<{ active: boolean; promptedName: string | null }>({ active: false, promptedName: null });
  useEffect(() => on('vtt:combat:cinematic', setCinematic), []);
  const waiting = cinematic.active && cinematic.promptedName !== character.name;
  const blocked = !sessionActive || dead || down || waiting || dmTurns.locked;
  const lastTypingSent = useRef(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  useAutosize(inputRef, input);
  // Pages counted back from the newest: 0 is the latest PAGE_SIZE messages.
  const [page, setPage] = useState(0);

  // Messages live above the open-guard so they survive close/reopen
  const [messages, setMessages] = useState<ChatMessageReceivedPayload[]>([]);
  const [rollingKeys, setRollingKeys] = useState<Set<string>>(new Set());
  const [doneKeys, setDoneKeys] = useState<Set<string>>(new Set());
  const [pinnedKeys, setPinnedKeys] = useState<Set<string>>(new Set());
  // Origin feat Lucky — which pending roll requests are armed to spend a Luck Point for Advantage.
  const [luckKeys, setLuckKeys] = useState<Set<string>>(new Set());

  useEffect(() => {
    return on('vtt:chat:message-received', msg => {
      setMessages(prev => [...prev, msg]);
    });
  }, []);
  useEffect(() => on('vtt:chat:history', setMessages), []);

  useEffect(() => on('vtt:roll:result', result => {
    setRollingKeys(prev => {
      const next = new Set(prev);
      for (const msg of messages) {
        for (const req of msg.checkRequests ?? []) {
          if (req.player === result.characterName && req.type === result.rollType && reqStat(req) === result.stat) {
            next.delete(reqKey(msg.timestamp, req));
          }
        }
      }
      return next;
    });
    setDoneKeys(prev => {
      const next = new Set(prev);
      for (const msg of messages) {
        for (const req of msg.checkRequests ?? []) {
          if (req.player === result.characterName && req.type === result.rollType && reqStat(req) === result.stat) {
            next.add(reqKey(msg.timestamp, req));
          }
        }
      }
      return next;
    });
  }), [messages]);

  useEffect(() => {
    if (scrollRef.current && page === 0) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [messages, page, dmThinking]); // dmThinking: the Continue item appears once the DM is done

  useEffect(() => {
    if (!open) return;
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') { e.preventDefault(); onClose(); }
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  function send() {
    const text = input.trim();
    if (!text) return;
    dispatch('vtt:chat:message-sent', { text, senderName: character.name, timestamp: Date.now() });
    changeInput('');
  }

  function changeInput(value: string) {
    setInput(value);
    const now = Date.now();
    if (!value.trim()) {
      if (lastTypingSent.current) dispatch('vtt:chat:typing', { typing: false });
      lastTypingSent.current = 0;
    } else if (now - lastTypingSent.current > TYPING_HEARTBEAT_MS) {
      dispatch('vtt:chat:typing', { typing: true });
      lastTypingSent.current = now;
    }
  }

  function pinMessage(key: string, msg: ChatMessageReceivedPayload) {
    dispatch('vtt:note:add', { text: msg.text, authorName: msg.senderName, pinnedBy: character.name });
    setPinnedKeys(prev => new Set([...prev, key]));
    setTimeout(() => setPinnedKeys(prev => {
      const next = new Set(prev);
      next.delete(key);
      return next;
    }), 2000);
  }

  function rollRequest(timestamp: number, req: CheckRequest) {
    const key = reqKey(timestamp, req);
    setRollingKeys(prev => new Set([...prev, key]));
    const stat = reqStat(req).toLowerCase();
    const useLuckPoint = luckKeys.has(key);
    const base = { characterId: character.id, campaignId: character.campaignId, stat, ...(useLuckPoint ? { useLuckPoint } : {}) };
    if (req.type === 'check') dispatch('vtt:roll:check', { ...base, skill: req.skill });
    else dispatch('vtt:roll:save', base);
  }

  function renderMessage(msg: ChatMessageReceivedPayload, i: number) {
    const myRequests = (msg.checkRequests ?? []).filter(r => r.player === character.name);
    const voice = voiceFor(msg);
    const readVoice = voice && hasVoice(voice) ? voice : undefined;
    return (
      <div className={`journal-msg${msg.variant === 'recap' ? ' journal-msg--recap' : msg.senderName === 'System' || msg.rulesNote ? ' journal-msg--system' : ''}`}>
        <div className="journal-msg-header">
          <span className="journal-msg-sender">{formatSender(msg.senderName)}</span>
          {msg.language && <span className="journal-msg-language">({msg.language})</span>}
          <span className="journal-msg-time">
            {new Date(msg.timestamp).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </span>
          <Tooltip
            as={Button}
            text={pinnedKeys.has(`${msg.timestamp}:${i}`) ? 'Pinned\nAdded to the notes.' : 'Pin\nCopy this message into the notes.'}
            variant="ghost"
            className="journal-roll-btn journal-icon-btn journal-pin-btn"
            aria-label={pinnedKeys.has(`${msg.timestamp}:${i}`) ? 'Pinned' : 'Pin message'}
            onClick={() => pinMessage(`${msg.timestamp}:${i}`, msg)}
            disabled={pinnedKeys.has(`${msg.timestamp}:${i}`)}
          >
            <svg className="journal-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 3h6l-1 6 4 4H6l4-4zM12 13v8" /></svg>
          </Tooltip>
          {readVoice && (
            <Tooltip as={Button} text={"Read aloud\nHear this message in its speaker's voice."} variant="ghost" className="journal-roll-btn journal-icon-btn journal-read-btn" aria-label="Read aloud" onClick={() => narrate(msg.text, readVoice, msg.npcVoice)}>
              <svg className="journal-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 9v6h4l5 4V5L8 9zM16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" /></svg>
            </Tooltip>
          )}
        </div>
        <div className="journal-msg-text">
          {msg.breakdown ? <RollTooltip breakdown={msg.breakdown}>{msg.text}</RollTooltip> : msg.text}
        </div>
        {myRequests.length > 0 && (
          <div className="journal-roll-requests">
            {myRequests.map(req => {
              const key = reqKey(msg.timestamp, req);
              if (doneKeys.has(key)) return null;
              const rolling = rollingKeys.has(key);
              const luckPoints = hasOriginFeat(character, 'Lucky') ? resourceCurrent(character, 'luckPoints') : 0;
              const luckArmed = luckKeys.has(key);
              return (
                <span key={key} className="journal-roll-request">
                  <Button
                    size="sm"
                    className={rolling ? 'journal-roll-cta--rolling' : undefined}
                    disabled={rolling}
                    onClick={() => rollRequest(msg.timestamp, req)}
                    leftIcon={
                      <svg className="journal-roll-cta-die" viewBox="0 0 24 24" aria-hidden="true">
                        <path d="M12 2 21 7v10l-9 5-9-5V7z M12 2 7.5 9.5h9z M3 7l4.5 2.5L12 17l4.5-7.5L21 7 M7.5 9.5 3 17h18l-4.5-7.5 M12 17v5" />
                      </svg>
                    }
                  >
                    {rolling ? 'Rolling…' : `Roll ${req.skill} ${req.type === 'save' ? 'Save' : 'Check'}`}
                  </Button>
                  {luckPoints > 0 && !rolling && (
                    <Tooltip as={Button} text="Spend a Luck Point on this roll for Advantage"
                      variant="ghost"
                      className={`journal-luck-toggle${luckArmed ? ' journal-luck-toggle--active' : ''}`}
                      onClick={() => setLuckKeys(prev => {
                        const next = new Set(prev);
                        if (next.has(key)) next.delete(key); else next.add(key);
                        return next;
                      })}
                    >
                      Luck ({luckPoints})
                    </Tooltip>
                  )}
                </span>
              );
            })}
          </div>
        )}
      </div>
    );
  }

  if (variant === 'full' && !open) return null;

  const pageCount = Math.max(1, Math.ceil(messages.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount - 1);
  const pageEnd = messages.length - currentPage * PAGE_SIZE;
  const pageStart = Math.max(0, pageEnd - PAGE_SIZE);
  // Continue: only once the DM has the last word and nobody is about to speak — typing always comes first.
  const canContinue = !blocked && !combatActive && !dmThinking && !input.trim() && !typers.length && isDmLine(messages.at(-1)?.senderName ?? '');

  return (
    <div className={variant === 'side' ? `journal-dock${open ? ' journal-dock--open' : ''}` : 'journal-scrim'} aria-hidden={variant === 'side' ? !open : undefined}>
      <div className="journal-panel">
        <div className="journal-header">
          <h2 className="journal-title">Adventure Log</h2>
          <Button variant="outline" color="secondary" className="sheet-close" onClick={onClose} aria-label="Close">×</Button>
        </div>

        <div className="journal-messages" ref={scrollRef}>
          {messages.length === 0 ? (
            <div className="journal-empty">
              <p className="journal-empty-text">The pages are blank.</p>
              <p className="journal-empty-hint">Roll a die or say something to begin the record.</p>
            </div>
          ) : (
            logSegments(messages.slice(pageStart, pageEnd), pageStart).map(seg => seg.kind === 'split'
              ? <SplitBlock key={`split:${seg.splitId}`} entries={seg.entries} live={seg.splitId === liveSplitId} renderMessage={renderMessage} />
              : <Fragment key={seg.entry.index}>{renderMessage(seg.entry.msg, seg.entry.index)}</Fragment>)
          )}
          {canContinue && currentPage === 0 && (
            <div className="journal-continue">
              <Tooltip as={Button} text={"Let the scene play on\nThe people around you carry on without you."} variant="ghost" size="sm" className="journal-continue-btn" onClick={() => dispatch('vtt:chat:continue', {})}>
                Continue
              </Tooltip>
            </div>
          )}
        </div>

        {dmThinking && (
          <div className="journal-msg journal-msg--recap journal-thinking">
            <div className="journal-msg-header">
              <span className="journal-msg-sender">Virtual DM</span>
              {dmTurns.turns.length > 1 && (
                <span className="journal-pips" aria-label={`${dmTurns.turns.filter(Boolean).length} of ${dmTurns.turns.length} replies ready`}>
                  {dmTurns.turns.map((done, i) => <span key={i} className={done ? 'journal-pip journal-pip--done' : 'journal-pip'} />)}
                </span>
              )}
            </div>
            <div className="journal-msg-text">
              <span className="journal-thinking-dots"><span>.</span><span>.</span><span>.</span></span>
            </div>
          </div>
        )}

        {typers.length > 0 && (
          <div className="journal-msg journal-thinking">
            <div className="journal-msg-header">
              <span className="journal-msg-sender">{typingLabel(typers)}</span>
            </div>
            <div className="journal-msg-text">
              <span className="journal-thinking-dots"><span>.</span><span>.</span><span>.</span></span>
            </div>
          </div>
        )}

        <Pagination page={pageCount - currentPage} totalPages={pageCount} onPageChange={page => setPage(pageCount - page)} />

        <div className="journal-input-row">
          <textarea
            ref={inputRef}
            className="journal-input notes-input"
            rows={1}
            value={input}
            onChange={e => changeInput(e.target.value)}
            onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); if (!blocked) send(); } }}
            placeholder={dead ? 'The dead cannot speak' : down ? `${character.name} is unconscious` : dmTurns.locked ? 'The DM is catching up…' : waiting ? (cinematic.promptedName ? `${cinematic.promptedName} has the moment…` : 'The DM is narrating…') : sessionActive ? 'Say something…' : 'Session hasn\'t started yet'}
            disabled={blocked}
          />
          <Button onClick={send} disabled={blocked || !input.trim()}>Send</Button>
        </div>
      </div>
    </div>
  );
}
