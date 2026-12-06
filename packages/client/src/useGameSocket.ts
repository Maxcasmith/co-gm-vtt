import { useEffect } from 'react';
import { setGameVoices } from './narration.ts';
import { io } from 'socket.io-client';
import type { ChatPayload, Character, EnemyStatBlock, TokenPosition, Dungeon, Quest, QuestlineSummary, QuestLogUpdate, StoryboardQueuePayload, Goal, PartyGroups, CurrencyDenomination, LocationDetail, NotePayload, PlayerWorldMap, RoutePreview, TownState, CalendarStart } from 'shared';
import type { Manoeuvre, Item, Weapon, Armor, Consumable, Ammunition, StoredFamiliar, ActiveCondition, CombatVictory, SpellAcEffect } from 'shared';
import { HIT_DICE, stripDmTags } from 'shared';
import type { Login } from './login.ts';
import { dispatch, on } from './events.ts';
import { loadRuntimeTilesets } from './dungeonThemes.ts';
import { genId } from './genId.ts';
import type { Dispatch, SetStateAction, RefObject } from 'react';
import { API, signOutToLobby } from './GamePage.tsx';
import { watchCredits } from './credits/watchCredits.ts';

export function useGameSocket({ login, socketRef, character, onCharacterUpdateRef, setEquipment, setTactics, setAiControlled, setConnected, setPartyCharacterIds, setTokenUrls, setPortraitUrls, setPartyHp, setPartyAiControlled, partyCharacterIdsRef, setItemNotifications, setAcquisitions, setGoals, setItemQtyOverrides, setInventoryOverride, setResourceOverrides, setFamiliars, setPactWeapon, setInspirationOverride, setAcEffects, setCurrencyNotifications, setEncounter, setLiveConditions, setElevations, applyMovement, setErrorNotifications, setTypers, setMapNotes, setSessionActive, setFirstSession, setIntroDone, setStoryboardQueue, setDmThinking, setDmTurns, setCombatActive, setPlayerHpState, setDownPlayerNames, setSlotOverrides, setDeadPlayerNames, setDeadCreatureIds, setDefeated, leaveForLobby, setPermadead, setVictory, setTokenPositions, setDungeonGenerating, setMapLoading, dungeonRef, setDungeon, setQuests, setQuestlines, setAct, lastQuestsRef, setQuestNotifications, setCongrats, setEpilogue, requestLeave, setWorldTimeSecs, setCalendar, setPartyGroups, setWorldMap, setTownState, setRoutePreviews, setPlaceDetail, selectedPlaceRef, generationLockedRef }: {
  login: Login;
  socketRef: RefObject<ReturnType<typeof io> | null>;
  character: Character;
  onCharacterUpdateRef: RefObject<(c: Character) => void>;
  setEquipment: Dispatch<SetStateAction<{ head?: string; body?: string; gloves?: string; boots?: string; mainHand?: string; offHand?: string; } | undefined>>;
  setTactics: Dispatch<SetStateAction<Manoeuvre[] | undefined>>;
  setAiControlled: Dispatch<SetStateAction<boolean | undefined>>;
  setConnected: Dispatch<SetStateAction<string[]>>;
  setPartyCharacterIds: Dispatch<SetStateAction<Record<string, string>>>;
  setTokenUrls: Dispatch<SetStateAction<Record<string, string>>>;
  setPortraitUrls: Dispatch<SetStateAction<Record<string, string>>>;
  setPartyHp: Dispatch<SetStateAction<Record<string, { current: number; max: number; }>>>;
  setPartyAiControlled: Dispatch<SetStateAction<Record<string, boolean>>>;
  partyCharacterIdsRef: RefObject<Record<string, string>>;
  setItemNotifications: Dispatch<SetStateAction<{ id: string; name: string; }[]>>;
  setAcquisitions: Dispatch<SetStateAction<(Item | Weapon | Armor | Consumable | Ammunition)[] | undefined>>;
  setGoals: Dispatch<SetStateAction<Goal[]>>;
  setItemQtyOverrides: Dispatch<SetStateAction<Record<string, number>>>;
  setInventoryOverride: Dispatch<SetStateAction<(Item | Weapon | Armor | Consumable | Ammunition)[] | null | undefined>>;
  setResourceOverrides: Dispatch<SetStateAction<Record<string, number> | null>>;
  setFamiliars: Dispatch<SetStateAction<StoredFamiliar[] | undefined>>;
  setPactWeapon: Dispatch<SetStateAction<{ itemId: string; conjured: boolean; damageType?: string; } | undefined>>;
  setInspirationOverride: Dispatch<SetStateAction<boolean | null>>;
  setAcEffects: Dispatch<SetStateAction<SpellAcEffect[]>>;
  setCurrencyNotifications: Dispatch<SetStateAction<{ id: string; denom: CurrencyDenomination; amount: number; }[]>>;
  setEncounter: Dispatch<SetStateAction<EnemyStatBlock[] | null>>;
  setLiveConditions: Dispatch<SetStateAction<ActiveCondition[] | undefined>>;
  setElevations: Dispatch<SetStateAction<Record<string, number>>>;
  applyMovement: (fn: (n: number) => number) => void;
  setErrorNotifications: Dispatch<SetStateAction<{ id: string; reason: string; }[]>>;
  setTypers: Dispatch<SetStateAction<string[]>>;
  setMapNotes: Dispatch<SetStateAction<NotePayload[]>>;
  setSessionActive: Dispatch<SetStateAction<boolean>>;
  setFirstSession: Dispatch<SetStateAction<boolean>>;
  setIntroDone: Dispatch<SetStateAction<boolean>>;
  setStoryboardQueue: Dispatch<SetStateAction<StoryboardQueuePayload | null>>;
  setDmThinking: Dispatch<SetStateAction<boolean>>;
  setDmTurns: Dispatch<SetStateAction<{ turns: boolean[]; locked: boolean }>>;
  setCombatActive: Dispatch<SetStateAction<boolean>>;
  setPlayerHpState: Dispatch<SetStateAction<{ current: number; max: number; temp?: number; } | null>>;
  setDownPlayerNames: Dispatch<SetStateAction<Set<string>>>;
  setSlotOverrides: Dispatch<SetStateAction<Pick<Character, "spellSlotsUsed" | "pactSlotsUsed"> | null>>;
  setDeadPlayerNames: Dispatch<SetStateAction<Set<string>>>;
  setDeadCreatureIds: Dispatch<SetStateAction<Set<string>>>;
  setDefeated: Dispatch<SetStateAction<boolean>>;
  leaveForLobby: () => void;
  setPermadead: Dispatch<SetStateAction<boolean>>;
  setVictory: Dispatch<SetStateAction<CombatVictory | null>>;
  setTokenPositions: Dispatch<SetStateAction<Record<string, { gx: number; gy: number; teleport?: boolean; }>>>;
  setDungeonGenerating: Dispatch<SetStateAction<boolean>>;
  setMapLoading: Dispatch<SetStateAction<boolean>>;
  dungeonRef: RefObject<Dungeon | null>;
  setDungeon: Dispatch<SetStateAction<Dungeon | null>>;
  setQuests: Dispatch<SetStateAction<Quest[]>>;
  setQuestlines: Dispatch<SetStateAction<QuestlineSummary[]>>;
  setAct: Dispatch<SetStateAction<number>>;
  lastQuestsRef: RefObject<Quest[] | null>;
  setQuestNotifications: Dispatch<SetStateAction<{ id: string; name: string; label: string; }[]>>;
  setCongrats: Dispatch<SetStateAction<{ dungeonName: string; theme?: string; questlines: { name: string; outcome: string; }[]; roster: Character[]; failed?: true; } | null>>;
  setEpilogue: Dispatch<SetStateAction<{ text: string; done: boolean; }>>;
  requestLeave: () => void;
  setWorldTimeSecs: Dispatch<SetStateAction<number>>;
  setCalendar: Dispatch<SetStateAction<CalendarStart | null>>;
  setPartyGroups: Dispatch<SetStateAction<PartyGroups | null>>;
  setWorldMap: Dispatch<SetStateAction<PlayerWorldMap | null>>;
  setTownState: Dispatch<SetStateAction<TownState>>;
  setRoutePreviews: Dispatch<SetStateAction<Record<string, RoutePreview>>>;
  setPlaceDetail: Dispatch<SetStateAction<LocationDetail | null>>;
  selectedPlaceRef: RefObject<string | null>;
  generationLockedRef: RefObject<boolean>;
}): void {
useEffect(() => {
    // The login token is the only way in (api socketHandlers/index.ts) — a refused one means it's
    // stale (a newer login replaced it) or the character is gone.
    const socket = io(API, { auth: { campaignId: login.campaignId, characterId: login.characterId, token: login.token } });
    socketRef.current = socket;
    watchCredits(socket);
    socket.on('connect_error', err => { if (err.message === 'unauthorized') signOutToLobby(character.campaignId); });
    fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
      .then(r => r.json())
      .then((c: Character) => {
        onCharacterUpdateRef.current(c);
        setEquipment(c.equipment);
        setTactics(c.tactics);
        setAiControlled(c.aiControlled);
      })
      .catch(() => {});
    socket.on('players:update', setConnected);
    socket.on('players:characters', map => {
      setPartyCharacterIds(map);
      setTokenUrls(Object.fromEntries(
        Object.entries(map).map(([name, charId]) => [name, `${API}/api/campaigns/${character.campaignId}/party/${charId}/token`])
      ));
      setPortraitUrls(Object.fromEntries(
        Object.entries(map).map(([name, charId]) => [name, `${API}/api/campaigns/${character.campaignId}/party/${charId}/portrait`])
      ));
      Object.entries(map).forEach(([name, charId]) => {
        if (name === character.name) return;
        fetch(`${API}/api/campaigns/${character.campaignId}/party/${charId}`)
          .then(r => r.json())
          .then((c: Character) => {
            if (!c?.stats) return;
            const derivedMax = (HIT_DICE[c.class] ?? 8) + Math.floor((c.stats.con - 10) / 2);
            const max = c.maxHp ?? derivedMax;
            const current = c.currentHp ?? max;
            setPartyHp(prev => ({ ...prev, [name]: { current, max } }));
            setPartyAiControlled(prev => ({ ...prev, [name]: !!c.aiControlled }));
            if (c.pendingRestChoices) dispatch('vtt:rest:choices:waiting', { characterName: name, waiting: true });
          })
          .catch(() => {});
      });
    });
    socket.on('character:aiControlled:update', ({ characterId, aiControlled }) => {
      const name = Object.entries(partyCharacterIdsRef.current).find(([, id]) => id === characterId)?.[0];
      if (name) setPartyAiControlled(prev => ({ ...prev, [name]: aiControlled }));
    });
    const toastItems = (names: string[]) => {
      const notifs = names.map(name => ({ id: genId(), name }));
      setItemNotifications(prev => [...prev, ...notifs]);
      notifs.forEach(n => setTimeout(() => setItemNotifications(prev => prev.filter(x => x.id !== n.id)), 8500));
    };
    socket.on('character:inventory:add', items => {
      const acquired = items as NonNullable<Character['inventory']>;
      setAcquisitions(prev => [...(prev ?? []), ...acquired]);
      toastItems(acquired.map(item => item.name));
    });
    socket.on('character:equipment:update', ({ characterId, slot, itemId }) => {
      if (characterId !== character.id) return;
      setEquipment(prev => ({ ...prev, [slot]: itemId ?? undefined }));
    });
    socket.on('character:tactics:update', ({ characterId, tactics, aiControlled }) => {
      if (characterId !== character.id) return;
      setTactics(tactics);
      setAiControlled(aiControlled);
    });
    socket.on('goals:update', ({ characterId, goals: g }) => {
      if (characterId !== character.id) return;
      setGoals(g);
    });
    socket.on('character:inventory:remove', ({ itemId, quantity }) => {
      setItemQtyOverrides(prev => ({ ...prev, [itemId]: quantity }));
    });
    socket.on('character:inventory:set', ({ characterId, inventory, received }) => {
      if (characterId !== character.id) return;
      // A pickup that stacked onto something already held comes as a whole-inventory set.
      if (received?.length) toastItems(received);
      setInventoryOverride(inventory);
      setAcquisitions([]);
      setItemQtyOverrides({});
    });
    // Generic resource-pool pushes (Rage, Second Wind, Luck Points, ...) — keeps CombatDock's
    // resourceCurrent()-driven pips (and Lucky's point count) live without a full character
    // refetch. Kept as a separate override (see itemQtyOverrides above) rather than merged into
    // `character` directly — this effect only runs once per character.name, so `character` here
    // would otherwise be a stale closure by the time this fires.
    socket.on('combat:player:featureResources', ({ characterId, resourceUses }) => {
      if (characterId !== character.id) return;
      setResourceOverrides(resourceUses);
    });
    socket.on('character:familiars:update', ({ characterId, familiars: next }) => {
      if (characterId === character.id) setFamiliars(next);
    });
    socket.on('character:pactWeapon:update', ({ characterId, pactWeapon: next }) => {
      if (characterId === character.id) setPactWeapon(next);
    });
    // Heroic Inspiration ready (Resolve full) or spent — same stale-closure reasoning as featureResources above.
    socket.on('character:inspiration:update', ({ heroicInspiration }) => {
      setInspirationOverride(heroicInspiration);
    });
    // Spells holding their AC up (Mage Armor, Shield) — the sheet's AC adds them (calcACBreakdown).
    socket.on('character:acEffects', ({ characterId, effects }) => {
      if (characterId === character.id) setAcEffects(effects);
    });
    socket.on('character:currency:update', ({ characterId, denom, amount }) => {
      if (characterId !== character.id) return;
      fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
        .then(r => r.json())
        .then((c: Character) => onCharacterUpdateRef.current(c))
        .catch(() => {});
      const id = genId();
      setCurrencyNotifications(prev => [...prev, { id, denom, amount }]);
      setTimeout(() => setCurrencyNotifications(prev => prev.filter(x => x.id !== id)), 8500);
    });
    socket.on('character:condition:update', ({ targetId, conditions }) => {
      // Creatures' conditions ride along too — the hotbar and map read who's Grappled by whom.
      setEncounter(prev => prev?.some(e => e.id === targetId) ? prev.map(e => (e.id === targetId ? { ...e, conditions } : e)) : prev);
      if (targetId !== character.id) return;
      setLiveConditions(conditions);
    });
    socket.on('combat:elevation:update', ({ targetId, elevationFt }) => {
      setElevations(prev => (elevationFt === 0
        ? Object.fromEntries(Object.entries(prev).filter(([id]) => id !== targetId))
        : { ...prev, [targetId]: elevationFt }));
    });
    socket.on('movement:granted', ({ ft }) => applyMovement(n => Math.max(0, n + ft))); // a negative grant takes it away (Steady Aim's Speed 0)
    socket.on('combat:cast:prompt', data => dispatch('vtt:combat:cast:prompt', data));
    socket.on('combat:attack:blocked', ({ reason }) => {
      const id = genId();
      setErrorNotifications(prev => [...prev, { id, reason }]);
      setTimeout(() => setErrorNotifications(prev => prev.filter(x => x.id !== id)), 4000);
    });

    // Bridge roll events from the UI → socket
    const unsubCheck = on('vtt:roll:check', payload => socket.emit('roll:check', payload));
    const unsubSave  = on('vtt:roll:save',  payload => socket.emit('roll:save',  payload));
    const unsubCastExploration = on('vtt:spell:cast:exploration', payload => socket.emit('spell:cast:exploration', payload));

    // DM text arrives with its [[TAG:...]] effect tags intact (kept for the DM's own prompt context) —
    // strip them here, the one place every chat display (log, narration, pinned notes) reads from.
    // Persisted history, as one replacement — on join, and again whenever Party Groups changes what this player may see.
    socket.on('chat:history', messages => dispatch('vtt:chat:history', messages.map((m: ChatPayload) => ({ ...m, text: stripDmTags(m.text) }))));

    // Bridge roll results → chat + typed event
    socket.on('roll:result', result => {
      dispatch('vtt:chat:message-received', {
        text: result.description,
        senderName: 'System',
        timestamp: Date.now(),
        breakdown: result.breakdown,
        splitId: result.splitId,
        trackIds: result.trackIds,
      });
      dispatch('vtt:roll:result', result);
    });

    // Bridge outgoing chat → socket, incoming → chat event
    const unsubChat = on('vtt:chat:message-sent', ({ text, senderName }) => {
      socket.emit('chat:message', { text, senderName });
    });
    socket.on('chat:message', payload => {
      dispatch('vtt:chat:message-received', { ...payload, text: stripDmTags(payload.text) });
      stopTyping(payload.senderName);
    });

    // Typing indicator — the typer heartbeats while typing, so a name expires on its own if the
    // "stopped" signal never arrives (disconnect, or a group move mid-sentence changed the audience).
    const typingTimers = new Map<string, ReturnType<typeof setTimeout>>();
    function stopTyping(name: string) {
      clearTimeout(typingTimers.get(name));
      typingTimers.delete(name);
      setTypers(prev => prev.filter(n => n !== name));
    }
    const unsubTyping = on('vtt:chat:typing', ({ typing }) => socket.emit('chat:typing', typing));
    const unsubContinue = on('vtt:chat:continue', () => socket.emit('chat:continue'));
    const unsubCursor = on('vtt:cursor:send', ({ cursor }) => socket.emit('cursor:move', cursor));
    socket.on('cursor:move', payload => dispatch('vtt:cursor:received', payload));
    const unsubPing = on('vtt:ping:send', ({ ping }) => socket.emit('cursor:ping', ping));
    socket.on('cursor:ping', payload => dispatch('vtt:ping:received', payload));
    socket.on('chat:typing', ({ name, typing }) => {
      if (!typing) { stopTyping(name); return; }
      clearTimeout(typingTimers.get(name));
      typingTimers.set(name, setTimeout(() => stopTyping(name), 4000));
      setTypers(prev => prev.includes(name) ? prev : [...prev, name]);
    });

    // Replay persisted notes on join, bridge outgoing/incoming like chat
    socket.on('note:history', (notes: NotePayload[]) => {
      notes.forEach(note => dispatch('vtt:note:received', note));
      setMapNotes(notes.filter(n => n.hex || n.locationSlug));
    });
    const unsubNoteAdd = on('vtt:note:add', payload => socket.emit('note:add', payload));
    socket.on('note:added', payload => {
      dispatch('vtt:note:received', payload);
      if (payload.hex || payload.locationSlug) setMapNotes(prev => [...prev, payload]);
    });

    socket.on('session:state', setSessionActive);
    // A co-GM game: the GM's Voices switch, or the VDM tagged in, decides whether anything is read aloud.
    socket.on('gm:state', gm => { setGameVoices(gm.vdmTagged || gm.ai.voices); dispatch('vtt:coGm', {}); });
    socket.on('session:first', setFirstSession);
    socket.on('session:ready', () => setIntroDone(true));
    socket.on('storyboard:queue', setStoryboardQueue);
    socket.on('dm:thinking', setDmThinking);
    socket.on('dm:turns', setDmTurns);
    socket.on('combat:state', active => {
      setCombatActive(active);
      dispatch('vtt:combat:state', { active });
      if (!active) {
        setEncounter(null);
        fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
          .then(r => r.json())
          .then((c: Character) => onCharacterUpdateRef.current(c))
          .catch(() => {});
      }
    });
    socket.on('combat:turn', data => dispatch('vtt:combat:turn', data));
    socket.on('combat:cinematic', data => dispatch('vtt:combat:cinematic', data));
    socket.on('combat:initiative', entry => dispatch('vtt:combat:initiative', { entry }));
    socket.on('combat:turn:order', entries => dispatch('vtt:combat:turn:order', { entries }));
    socket.on('combat:attack:result', result => dispatch('vtt:combat:attack:result', result));
    socket.on('combat:spell:attack:result', result => dispatch('vtt:combat:spell:attack:result', result));
    socket.on('combat:spell:save:result', result => dispatch('vtt:combat:spell:save:result', result));
    socket.on('combat:effect:aura:start', data => dispatch('vtt:combat:effect:aura:start', data));
    socket.on('combat:effect:aura:end', data => dispatch('vtt:combat:effect:aura:end', data));
    socket.on('combat:effect:impact', data => dispatch('vtt:combat:effect:impact', data));
    socket.on('combat:damage:dealt', data => dispatch('vtt:combat:damage:dealt', data));
    socket.on('combat:unarmed', data => dispatch('vtt:combat:unarmed', data));
    socket.on('combat:spell:vfx', data => dispatch('vtt:combat:spell:vfx', data));
    socket.on('combat:concentration', data => dispatch('vtt:combat:concentration', data));
    socket.on('combat:mark', data => dispatch('vtt:combat:mark', data));
    socket.on('combat:raging', data => dispatch('vtt:combat:raging', data));
    socket.on('combat:werewolf', data => dispatch('vtt:combat:werewolf', data));
    socket.on('combat:invisible', data => dispatch('vtt:combat:invisible', data));
    socket.on('combat:player:damage', data => {
      dispatch('vtt:combat:player:damage', data);
      if (data.characterId === character.id) setPlayerHpState({ current: data.currentHp, max: data.maxHp, temp: data.tempHp });
      setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp, max: data.maxHp } }));
      if (data.currentHp <= 0) setDownPlayerNames(prev => new Set([...prev, data.characterName]));
      else setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    socket.on('combat:player:tempHp', data => {
      dispatch('vtt:combat:player:tempHp', data);
      if (data.characterId === character.id) setPlayerHpState(prev => prev ? { ...prev, temp: data.tempHp } : { current: character.currentHp ?? 0, max: character.maxHp ?? 0, temp: data.tempHp });
    });
    socket.on('combat:player:heal', data => {
      dispatch('vtt:combat:player:heal', data);
      if (data.characterId === character.id) setPlayerHpState(prev => ({ current: data.currentHp, max: data.maxHp, temp: prev?.temp }));
      setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp, max: data.maxHp } }));
      if (data.currentHp > 0) setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    socket.on('combat:player:slots', data => {
      dispatch('vtt:combat:player:slots', data);
      if (data.characterId === character.id) setSlotOverrides({ spellSlotsUsed: data.spellSlotsUsed, pactSlotsUsed: data.pactSlotsUsed });
    });
    socket.on('combat:downed:sync', ({ downNames, deadNames, deadCreatureIds: ids, players }) => {
      for (const p of players) {
        setPartyHp(prev => ({ ...prev, [p.name]: { current: p.currentHp, max: p.maxHp } }));
        if (p.id === character.id) setPlayerHpState({ current: p.currentHp, max: p.maxHp, temp: p.tempHp });
      }
      setDownPlayerNames(new Set(downNames));
      setDeadPlayerNames(prev => new Set([...prev, ...deadNames]));
      setDeadCreatureIds(new Set(ids));
    });
    socket.on('combat:death:save', data => dispatch('vtt:combat:death:save', data));
    socket.on('combat:defeat', () => { dispatch('vtt:combat:defeat', {}); setDefeated(true); });
    socket.on('party:dead', names => setDeadPlayerNames(new Set(names)));
    socket.on('party:revived', ({ characterName }) => {
      setDeadPlayerNames(prev => { const s = new Set(prev); s.delete(characterName); return s; });
      setDownPlayerNames(prev => { const s = new Set(prev); s.delete(characterName); return s; });
    });
    socket.on('session:kicked', () => leaveForLobby());
    socket.on('combat:player:dead', data => {
      dispatch('vtt:combat:player:dead', data);
      if (data.permanent && data.characterId === character.id) setPermadead(true);
      setDeadPlayerNames(prev => new Set([...prev, data.characterName]));
      setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    const unsubConsumableUsed = on('vtt:consumable:used', ({ item, characterId, targetName }) => {
      socket.emit('consumable:used', { characterId, itemId: item.id, ...(targetName ? { targetName } : {}) });
    });
    socket.on('consumable:heal:result', data => {
      dispatch('vtt:consumable:heal:result', data);
      if (data.characterId === character.id) setPlayerHpState(prev => ({ current: data.currentHp, max: data.maxHp, temp: prev?.temp }));
      setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp, max: data.maxHp } }));
      if (data.currentHp > 0) setDownPlayerNames(prev => { const s = new Set(prev); s.delete(data.characterName); return s; });
    });
    socket.on('rest:result', data => {
      if (data.resting && data.currentHp != null && data.maxHp != null) {
        setPartyHp(prev => ({ ...prev, [data.characterName]: { current: data.currentHp!, max: data.maxHp! } }));
      }
      if (data.characterId !== character.id) return;
      if (data.resting && data.currentHp != null && data.maxHp != null) {
        setPlayerHpState(prev => ({ current: data.currentHp!, max: data.maxHp!, temp: prev?.temp }));
        if (data.spellSlotsUsed) setSlotOverrides({ spellSlotsUsed: data.spellSlotsUsed, pactSlotsUsed: data.pactSlotsUsed });
        if (data.resourceUses) setResourceOverrides(data.resourceUses);
        fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
          .then(r => r.json())
          .then((c: Character) => onCharacterUpdateRef.current(c))
          .catch(() => {});
      }
      dispatch('vtt:rest:result', data);
    });
    socket.on('creature:update', data => {
      dispatch('vtt:creature:update', data);
      if (data.effects.includes('Dead')) setDeadCreatureIds(prev => new Set([...prev, data.id]));
    });
    socket.on('combat:victory', data => {
      dispatch('vtt:combat:victory', data);
      setVictory(data);
    });
    // xp lands on kill, scores land on endCombat (~7s later) — both fire this once their write
    // actually completes, so the sheet's xp bar and Scores tab don't wait on an unrelated event.
    const unsubRefetch = on('vtt:character:refetch', () => {
      fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
        .then(r => r.json())
        .then((c: Character) => onCharacterUpdateRef.current(c))
        .catch(() => {});
    });
    socket.on('character:reward:update', ({ characterId }: { characterId: string }) => {
      if (characterId !== character.id) return;
      fetch(`${API}/api/campaigns/${character.campaignId}/party/${character.id}`)
        .then(r => r.json())
        .then((c: Character) => onCharacterUpdateRef.current(c))
        .catch(() => {});
    });
    socket.on('token:moved', (pos: TokenPosition) => {
      setTokenPositions(prev => ({ ...prev, [pos.tokenId]: { gx: pos.gx, gy: pos.gy, ...(pos.teleport && { teleport: true }) } }));
    });
    socket.on('encounter:generating', () => dispatch('vtt:encounter:generating', {}));
    socket.on('climax:pending', () => dispatch('vtt:climax', { pending: true }));
    socket.on('climax:ready', () => dispatch('vtt:climax', { pending: false }));
    socket.on('encounter:ready', enemies => { setEncounter(enemies); dispatch('vtt:encounter:ready', { enemies }); });
    socket.on('encounter:failed', () => dispatch('vtt:encounter:failed', {}));
    socket.on('session:recap', ({ text, senderName, checkRequests, splitId, trackIds, voiceAs, npcVoice, language }) => {
      dispatch('vtt:chat:message-received', { text: stripDmTags(text), senderName, timestamp: Date.now(), variant: 'recap', checkRequests, splitId, trackIds, voiceAs, npcVoice, language });
    });
    socket.on('combat:player:resources', data => dispatch('vtt:combat:player:resources', data));
    socket.on('poll:open', poll => dispatch('vtt:poll:update', poll));
    socket.on('poll:update', poll => dispatch('vtt:poll:update', poll));
    socket.on('scene:offer', offer => dispatch('vtt:scene:offer', offer));
    socket.on('poll:closed', closed => dispatch('vtt:poll:closed', closed));
    socket.on('trade:update', view => dispatch('vtt:trade:update', view));
    socket.on('trade:closed', closed => dispatch('vtt:trade:closed', closed));
    socket.on('party:allies:changed', () => dispatch('vtt:allies:changed', {}));
    socket.on('combat:reaction:offer', data => dispatch('vtt:combat:reaction:offer', data));
    socket.on('combat:reaction:close', data => dispatch('vtt:combat:reaction:close', data));
    socket.on('combat:alert:pause', data => dispatch('vtt:combat:alert:pause', data));
    socket.on('combat:alert:preview', data => dispatch('vtt:combat:alert:preview', data));
    socket.on('combat:alert:resolved', data => dispatch('vtt:combat:alert:resolved', data));
    socket.on('combat:alert:pause:end', () => dispatch('vtt:combat:alert:pause:end', {}));
    socket.on('combat:log', data => dispatch('vtt:combat:log', { kind: 'text', ...data }));
    socket.on('combat:roll', data => dispatch('vtt:combat:log', { kind: 'roll', timestamp: Date.now(), ...data }));
    socket.on('dungeon:generating', () => { setDungeonGenerating(true); setMapLoading(true); });
    // Generation threw server-side — dungeon:loaded is never coming, so drop the loading screen
    // (and the input lockout with it) instead of leaving the party stuck behind it.
    socket.on('dungeon:failed', () => { setDungeonGenerating(false); setMapLoading(false); });
    socket.on('dungeon:loaded', dungeon => {
      setDungeonGenerating(false);
      // Only a different map raises the screen — dungeon:loaded is also the rebroadcast channel for
      // a door opening or a room being marked visited, and those must not flash a loading screen
      // over a map that's been on the table for an hour.
      if (dungeonRef.current?.id !== dungeon.id) setMapLoading(true);
      // A different map entirely (this group walked into a dungeon or a combat arena, or out of
      // one) — drop the old map's tokens instead of merging, or its party lingers as ghosts on the
      // new floor. Compared against the ref, never inside the setDungeon updater: React runs
      // updaters during render, where a nested setState is dropped (which left the old map on
      // screen until the next interaction forced a re-render).
      if (dungeonRef.current && dungeonRef.current.id !== dungeon.id) setTokenPositions(dungeon.positions ?? {});
      dungeonRef.current = dungeon;
      setDungeon(dungeon);
      dispatch('vtt:dungeon:loaded', dungeon);
      loadRuntimeTilesets();
    });
    socket.on('dungeon:cleared', () => { dungeonRef.current = null; setDungeon(null); setTokenPositions({}); setMapLoading(false); });
    socket.on('quest:update', ({ quests: q, questlines, act: a, newQuests }: QuestLogUpdate) => {
      setQuests(q);
      setQuestlines(questlines);
      setAct(a);
      // Every quest change toasts: new ones (the server names them), and — diffed against the last
      // list this socket saw — ones completed or given a new log entry. The join-time list only seeds.
      const before = lastQuestsRef.current;
      lastQuestsRef.current = q;
      const notifs = [
        ...(newQuests ?? []).map(nq => ({ id: genId(), name: nq.name, label: 'New quest' })),
        ...(before ? q.flatMap(nq => {
          const old = before.find(o => o.id === nq.id);
          if (!old) return [];
          if (nq.status === 'resolved' && old.status !== 'resolved') return [{ id: genId(), name: nq.name, label: 'Quest complete' }];
          if (nq.status === 'failed' && old.status !== 'failed') return [{ id: genId(), name: nq.name, label: 'Quest failed' }];
          if (nq.log.length > old.log.length) return [{ id: genId(), name: nq.name, label: 'Quest updated' }];
          return [];
        }) : []),
      ];
      setQuestNotifications(prev => [...prev, ...notifs]);
      notifs.forEach(n => setTimeout(() => setQuestNotifications(prev => prev.filter(x => x.id !== n.id)), 8500));
    });
    socket.on('game:complete', ({ dungeonName, theme, questlines, failed }) => {
      const show = (roster: Character[]) => setCongrats({ dungeonName, ...(theme ? { theme } : {}), questlines, roster, ...(failed ? { failed } : {}) });
      fetch(`${API}/api/campaigns/${character.campaignId}/party${failed ? '?dead=1' : ''}`)
        .then(r => r.json())
        .then(show)
        .catch(() => show([]));
    });
    socket.on('game:epilogue', ({ token, done }) => setEpilogue(prev => ({ text: prev.text + (token ?? ''), done: prev.done || !!done })));
    socket.on('game:left', requestLeave);
    socket.on('clock:update', ({ worldTimeSecs: t, calendar: c }) => { setWorldTimeSecs(t); if (c) setCalendar(c); });
    socket.on('groups:update', setPartyGroups);
    socket.on('npc:conversation', c => dispatch('vtt:npc:conversation', c));
    socket.on('shop:open', v => dispatch('vtt:shop:open', v));
    socket.on('board:open', v => dispatch('vtt:board:open', v));
    socket.on('board:loading', () => dispatch('vtt:board:loading', {}));
    socket.on('board:close', () => dispatch('vtt:board:close', {}));
    socket.on('shop:update', v => dispatch('vtt:shop:update', v));
    socket.on('shop:close', () => dispatch('vtt:shop:close', {}));
    socket.on('downtime:open', d => dispatch('vtt:downtime:open', d));
    socket.on('downtime:close', () => dispatch('vtt:downtime:close', {}));
    socket.on('downtime:refused', d => dispatch('vtt:downtime:refused', d));
    socket.on('downtime:status', d => dispatch('vtt:downtime:status', d));
    socket.on('map:state', setWorldMap);
    socket.on('town:state', setTownState);
    socket.on('town:moved', ({ town, name, gx, gy }) => setTownState(s => {
      const t = s.town;
      if (!t || t.slug !== town) return s;
      return { ...s, town: { ...t, positions: { ...t.positions, [name]: { gx, gy } } } };
    }));
    socket.on('map:route:preview', preview => setRoutePreviews(prev => ({ ...prev, [preview.player]: preview })));
    socket.on('map:location', setPlaceDetail);
    // A note written about the open place — refresh its panel so the note shows there too.
    socket.on('note:added', note => {
      if (note.locationSlug && selectedPlaceRef.current) socket.emit('map:location:get', { slug: selectedPlaceRef.current });
    });

    const unsubTokenMove = on('vtt:token:move', pos => {
      // The loading screen blocks new input, but a drag already in hand when it came up still
      // drops here — the server refuses it (fight still setting up), so don't move it locally either.
      if (generationLockedRef.current) return;
      socket.emit('token:move', pos);
      setTokenPositions(prev => ({ ...prev, [pos.tokenId]: { gx: pos.gx, gy: pos.gy } }));
    });
    const unsubTurnEnd      = on('vtt:combat:turn:end', () => socket.emit('combat:turn:end'));
    const unsubPollVote     = on('vtt:poll:vote', payload => socket.emit('poll:vote', payload));
    const unsubPollRetract  = on('vtt:poll:retract', payload => socket.emit('poll:retract', payload));
    const unsubSceneEnter   = on('vtt:scene:enter', payload => socket.emit('scene:enter', payload));
    const unsubTrade = [
      on('vtt:trade:open', payload => socket.emit('trade:open', payload)),
      on('vtt:trade:offer', payload => socket.emit('trade:offer', payload)),
      on('vtt:trade:request', payload => socket.emit('trade:request', payload)),
      on('vtt:trade:accept', payload => socket.emit('trade:accept', payload)),
      on('vtt:trade:decline', payload => socket.emit('trade:decline', payload)),
    ];
    const unsubRestRequest  = on('vtt:rest:request', () => socket.emit('rest:open'));
    const unsubEscape       = on('vtt:condition:escape:attempt', payload => socket.emit('combat:condition:escape', payload));
    const unsubStand        = on('vtt:combat:stand', payload => socket.emit('combat:stand', payload));
    const unsubStudy        = on('vtt:combat:illusion:investigate', payload => socket.emit('combat:illusion:investigate', payload));
    // Homebrew Hunter's Echo (StudySidebar): the list, the learning roll, and the replace-or-cancel answer.
    const unsubEnemySkill   = [
      on('vtt:combat:study:open', payload => socket.emit('combat:study:open', payload)),
      on('vtt:combat:study:learn', payload => socket.emit('combat:study:learn', payload)),
      on('vtt:combat:study:keep', payload => socket.emit('combat:study:keep', payload)),
    ];
    socket.on('combat:study:moves', data => dispatch('vtt:combat:study:moves', data));
    socket.on('combat:study:full', data => dispatch('vtt:combat:study:full', data));
    const unsubMoveImage    = on('vtt:combat:illusion:move', payload => socket.emit('combat:illusion:move', payload));
    const unsubMoveHazard   = on('vtt:combat:hazard:move', payload => socket.emit('combat:hazard:move', payload));
    const unsubRelease      = on('vtt:combat:grapple:release', payload => socket.emit('combat:grapple:release', payload));
    const unsubLevelUp      = on('vtt:character:levelUp', payload => socket.emit('character:levelUp', payload));
    socket.on('character:levelUp:result', result => dispatch('vtt:character:levelUp:result', result));
    const unsubRestChoices  = on('vtt:rest:choices:submit', payload => socket.emit('rest:choices:submit', payload));
    socket.on('rest:choices:waiting', data => dispatch('vtt:rest:choices:waiting', data));
    const unsubRestFood     = on('vtt:rest:food', payload => socket.emit('rest:food', payload));
    socket.on('rest:food', pot => dispatch('vtt:rest:food:update', pot));
    socket.on('rest:choices:result', result => {
      dispatch('vtt:rest:choices:result', result);
      if (result.ok) dispatch('vtt:character:refetch', {});
    });
    const unsubElevation    = on('vtt:combat:elevation:set', payload => socket.emit('combat:elevation:set', payload));
    const unsubDisengage    = on('vtt:combat:disengage', payload => socket.emit('combat:disengage', payload));
    const unsubStdAction    = on('vtt:combat:standardAction:used', payload => socket.emit('combat:standardAction:used', payload));
    const unsubUnlock       = on('vtt:combat:unlock:use', payload => socket.emit('combat:unlock:use', payload));
    const unsubShield       = on('vtt:combat:shield', payload => socket.emit('combat:shield', payload));
    const unsubAlertSelect  = on('vtt:combat:alert:select', payload => socket.emit('combat:alert:select', { ...payload, campaignId: character.campaignId }));
    const unsubAlertResolve = on('vtt:combat:alert:resolve', payload => socket.emit('combat:alert:resolve', { ...payload, campaignId: character.campaignId }));
    const unsubHealerKit    = on('vtt:combat:healerKit:use', payload => socket.emit('combat:healerKit:use', payload));
    const unsubDoorToggle   = on('vtt:door:toggle', ({ doorId }) => socket.emit('door:toggle', { campaignId: character.campaignId, doorId, characterName: character.name }));
    const unsubStairsUse    = on('vtt:stairs:use', ({ stairsId }) => socket.emit('stairs:use', { campaignId: character.campaignId, stairsId, characterName: character.name }));

    return () => {
      socketRef.current = null;
      socket.disconnect();
      unsubCheck();
      unsubSave();
      unsubCastExploration();
      unsubChat();
      unsubTyping();
      unsubContinue();
      unsubCursor();
      unsubPing();
      typingTimers.forEach(clearTimeout);
      unsubNoteAdd();
      unsubTokenMove();
      unsubTurnEnd();
      unsubPollVote();
      unsubSceneEnter();
      unsubTrade.forEach(u => u());
      unsubPollRetract();
      unsubRestRequest();
      unsubEscape();
      unsubStand();
      unsubStudy();
      unsubEnemySkill.forEach(u => u());
      unsubMoveImage(); unsubMoveHazard();
      unsubRelease();
      unsubLevelUp();
      unsubRestChoices();
      unsubRestFood();
      unsubRefetch();
      unsubElevation();
      unsubDisengage();
      unsubStdAction();
      unsubUnlock();
      unsubShield();
      unsubAlertSelect();
      unsubAlertResolve();
      unsubHealerKit();
      unsubConsumableUsed();
      unsubDoorToggle();
      unsubStairsUse();
    };
  }, [character.name]);
}
