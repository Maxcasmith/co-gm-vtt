import { useEffect, useRef, useState } from 'react';
import type { AiFeature, AiWorkflow, AppConfig, AudioWorkflow, CustomVoice, ModelTier, StoryProvider, ReasoningEffort, TextWorkflow, VoiceTier, WorkflowType } from 'shared';
import { OPENAI_TTS_VOICES, workflowTypeOf } from 'shared';
import AdminPageShell from './AdminPageShell.tsx';
import ApiKeysSidebar from './ApiKeysSidebar.tsx';
import { Button } from './components/Button/Button.tsx';
import { useAppMeta } from './AppMetaContext.tsx';
import { useModelCatalog, type ModelCatalog } from './useModelCatalog.ts';
import { previewVoice } from './narration.ts';
import { genId } from './genId.ts';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';
import { ImageChainEditor } from './ImageChainEditor.tsx';
import { adminTokenHeader } from './adminAuth.ts';

interface Props {
  /** Custom-voice previews send an unsaved host to the API, which only fetches it for the admin. */
  adminToken: string;
  onHome: () => void;
  onOpenCustomProviders: () => void;
}

const API = `http://${window.location.hostname}:3001`;

const AI_FEATURES: { id: AiFeature; label: string; description: string; group: string }[] = [
  // ── Narrative ──
  {
    id: 'campaignConcepts', label: 'Campaign Concepts', group: 'Narrative',
    description: 'Writes the opening pitch for a new campaign from its tags. Runs once at campaign creation — quality over speed.',
  },
  {
    id: 'dungeonPremise', label: 'Dungeon Crawl Premise', group: 'Narrative',
    description: 'Writes the short premise for a dungeon-crawl campaign (no full world, just a hook). Runs once at creation.',
  },
  {
    id: 'dungeonScenarioSynopsis', label: 'Dungeon Scenario Synopsis', group: 'Narrative',
    description: 'Writes the rich scenario synopsis for a dungeon-crawl campaign — shown in the game lobby and used to guide the dungeon itself (rooms, goal, storyboard). Runs once at creation, before the dungeon is generated.',
  },
  {
    id: 'backstoryGeneration', label: 'Backstory Generation', group: 'Narrative',
    description: 'Drafts a character backstory during character creation. Player is waiting on this — balance speed and quality.',
  },
  {
    id: 'backstoryCheck', label: 'Backstory Check', group: 'Narrative',
    description: 'Scores a player-written backstory against world lore and suggests fixes. Player-facing during character creation.',
  },
  {
    id: 'characterConceptSuggestion', label: 'Character Concept Suggestion', group: 'Narrative',
    description: 'Turns a beginner’s free-text character fantasy into a few concrete class/species/skills/spells builds. Player-facing at the start of character creation — player is waiting on this.',
  },
  {
    id: 'characterBuildPick', label: 'Character Auto-Build', group: 'Narrative',
    description: 'Build This Character: picks background, class features, skills, spells and starting gear from fixed lists, one short call per step. A small, fast model is enough. Unassigned, it uses GPT-6 Luna at low effort.',
  },
  {
    id: 'worldLoreSync', label: 'World Lore Sync', group: 'World',
    description: 'After a character is finalized, extracts NPCs/locations/quest hooks from their backstory into the world. Fire-and-forget background task — never blocks character creation.',
  },
  {
    id: 'storyboardCaptions', label: 'Storyboard Captions', group: 'Narrative',
    description: 'Directs every storyboard in passes — a story roadmap, a cast list, the voiceover script, the shot plan and a critic that sends the script or shots back once — then the images are drawn one layer at a time.',
  },
  {
    id: 'nemesisGeneration', label: 'Nemesis Generation', group: 'World',
    description: 'Evaluates surviving enemies after combat to decide if one becomes a recurring nemesis. Runs once per fight, in the background.',
  },
  {
    id: 'dmBrief', label: 'DM Brief', group: 'Narrative',
    description: 'One-time setup brief when a module is imported — picks the starting location from the module’s locations/NPCs/factions.',
  },
  {
    id: 'questGeneration', label: 'Quest Generation', group: 'Narrative',
    description: 'Generates new undiscovered quests when the party is running low. Runs in the background between scenes.',
  },
  {
    id: 'dmChatResponse', label: 'DM Chat Response', group: 'Narrative',
    description: 'The live Virtual DM reply to chat — the most latency-sensitive narrative call, players are watching it stream in real time.',
  },
  {
    id: 'sessionTriage', label: 'Session Triage', group: 'Narrative',
    description: 'End-of-session pass that reads the chat log and creates/updates NPCs, locations, and factions. Background batch job, not time-critical.',
  },
  {
    id: 'transcriptStrip', label: 'Voice Transcript Strip', group: 'Narrative',
    description: 'Games played on Discord: trims the call\'s transcript down to what the session notes need before triage reads it. One call per session, background batch job. Unassigned, it uses the session triage model.',
  },
  {
    id: 'sessionRecap', label: 'Session Recap', group: 'Narrative',
    description: 'Summarizes the previous session at the start of a new one. Player-facing but only runs once per session start.',
  },
  {
    id: 'tagEffectProcessing', label: 'Tag & Effect Processing', group: 'Narrative',
    description: 'Parses the Virtual DM’s raw response into structured effects (loot, combat triggers, quest updates). Structured extraction, not prose — a fast model usually suffices.',
  },
  {
    id: 'dmBlend', label: 'Virtual DM Reply Blend', group: 'Narrative',
    description: 'When several players’ turns queue up at once, merges the Virtual DM’s held replies into one before the table sees them. One short call on visible text only — the cheapest model is fine. Unassigned, it uses Tag & Effect Processing’s model, then the Virtual DM’s.',
  },
  {
    id: 'actionClassifier', label: 'Action Classifier', group: 'Narrative',
    description: 'Reads each player message and decides the physical action the game carries out (a roll, taking, giving, using, travelling, accepting a job) before the DM narrates. A small, fast model is enough. Unassigned, it uses the Virtual DM’s model.',
  },
  {
    id: 'wandJudge', label: 'Wand Judge', group: 'Narrative',
    description: 'Decides whether a player holding a cored wand just did something its creature respects or scorns — ten yes/no questions per turn, strict. A small, fast model is enough. Unassigned, it uses the Action Classifier’s model.',
  },
  {
    id: 'dungeonDirector', label: 'Dungeon Director', group: 'Narrative',
    description: 'Decides how a dungeon reacts to what the party just did — doors, arrivals, a freed captive following — and writes the next quest of each story thread, or ends one. Runs only when something story-relevant happened. Reasoning matters more than speed. Unassigned, it uses the Virtual DM’s model.',
  },
  {
    id: 'dungeonAdaptation', label: 'Dungeon Adaptation', group: 'Narrative',
    description: 'Bends a dungeon when its story moves — a thread answered, a key thing taken, destroyed or transformed — following the change through the story to every force and thread it touches. Three short calls, a handful of times per dungeon; judgement matters more than speed. Unassigned, it uses the Dungeon Director’s model.',
  },
  {
    id: 'dungeonStory', label: 'Dungeon Story', group: 'World',
    description: 'Writes a new dungeon’s story beneath its strands — the central force, how its world works, who wants what, the natures of the things that matter, and what happens when key things change. Once per generated dungeon, streamed.',
  },
  {
    id: 'dungeonEpilogue', label: 'Dungeon Epilogue', group: 'Narrative',
    description: 'Writes the ending on the Congratulations screen: how each story thread resolved and how the tale ends because of it. Once per finished dungeon, streamed. Unassigned, it uses the Virtual DM’s model.',
  },
  {
    id: 'plotHookNormalize', label: 'Plot Hook Normalization', group: 'Narrative',
    description: 'Abstracts an admin-authored plot arc into a reusable, genre-agnostic skeleton for the Plot Hook Pool. Runs once per hook, on save — quality over speed, since a weak abstraction here degrades every later use of that hook.',
  },
  {
    id: 'puzzleDesign', label: 'Puzzle Design', group: 'Narrative',
    description: 'Designs each dungeon puzzle — who set it and why, then what each layer is and what is in front of the party. Once per dungeon. The engine picks every answer, so this is the fiction, not the logic. Unassigned, it uses the dungeon generation model.',
  },
  {
    id: 'arenaBrief', label: 'Arena From a Brief', group: 'World',
    description: 'Co-GM games: reads the GM\'s description of a battle map and names its ground, light and what stands there, before the prop passes furnish it. One small call per arena. Unassigned, it uses the dungeon generation model.',
  },
  {
    id: 'puzzleClues', label: 'Puzzle Clues', group: 'Narrative',
    description: 'Writes each puzzle clue — one fact, in its writer\'s voice — after the puzzle itself is designed. Short, tightly checked calls, several per puzzle: a cheap model is the fit. Unassigned, it uses the dungeon generation model.',
  },
  {
    id: 'puzzleSolver', label: 'Puzzle Solver', group: 'Narrative',
    description: 'Checks each generated puzzle layer can be solved from its clues alone (it never sees the answer) and that its warning warns of what really happens. Once per layer at dungeon generation — cheap and reasoning-on is the fit.',
  },
  {
    id: 'puzzleNormalize', label: 'Puzzle Normalization', group: 'Narrative',
    description: 'Abstracts an admin-authored puzzle into a reusable template for the Puzzle Pool — its layers, what each tests and what a wrong answer costs, with every prop and name stripped. Runs once per puzzle, on save — quality over speed.',
  },
  // ── World ──
  {
    id: 'worldGeneration', label: 'World Generation', group: 'World',
    description: 'Generates the whole world for a one-shot in a single call. Runs once at creation — quality over speed. Campaign worlds fall back to this model for any World pass left unassigned.',
  },
  {
    id: 'worldFrame', label: 'World Frame (passes 1 & 1.5)', group: 'World',
    description: 'A new campaign\'s skeleton: the world and its starting town while players wait, then every other region, its faction, and every settlement and wilderness site with a short brief in the background. Lists more than prose, but every later pass builds on it — a mid-tier model is a good fit.',
  },
  {
    id: 'worldSeed', label: 'World Seeding (passes 1 & 3)', group: 'World',
    description: 'Fills each settlement with places, NPCs and their quests — the starting town while players wait, then every other town in the background. Around 160 calls per campaign, so a cheap, fast model is ideal.',
  },
  {
    id: 'worldLore', label: 'World Lore (passes 1 & 2)', group: 'World',
    description: 'Works out how each region and settlement actually runs: its design, secrets, defence, economy, trade and logistics, then the world\'s history and story acts. The starting town while players wait, the rest in the background. A strong reasoning model earns its cost here.',

  },
  {
    id: 'dungeonGeneration', label: 'Dungeon Generation', group: 'World',
    description: 'Generates dungeon layouts, both at dungeon-crawl campaign creation and mid-session when a dungeon effect triggers.',
  },
  {
    id: 'genreClassification', label: 'Tile Genre Classification', group: 'World',
    description: 'Picks a campaign\'s setting and tone from its tags at creation, so dungeons reuse matching floor art. One tiny call per campaign — a cheap, fast model is ideal. Falls back to the Dungeon Generation model if unassigned.',
  },
  {
    id: 'propSelection', label: 'Prop Selection', group: 'World',
    description: 'Picks what furnishes each dungeon room and combat arena — which props, how many, their size, and the description their art is drawn from. Runs before layout, so a fast model shortens every wait; descriptions become catalogue art that later maps reuse, so not the weakest one. Falls back to the Dungeon Generation model if unassigned.',
  },
  {
    id: 'roomLayout', label: 'Room Layout', group: 'World',
    description: 'Arranges the picked props inside each room as a grid drawing — grouping, facing, keeping doorways clear. Spatial work: needs a reasoning model, and a weak one sends more rooms to the plain zone placer. One call per room, all rooms at once. Falls back to the Dungeon Generation model if unassigned.',
  },
  {
    id: 'roomDescription', label: 'Room Descriptions', group: 'World',
    description: 'Writes the few sentences a party reads on walking into a dungeon room, from its list of new details (smells, sounds, a fresh body). Small job, fires on room entry while players wait — the fastest cheap model is ideal. Unassigned = the plain detail list is posted instead.',
  },
  {
    id: 'worldStateAdvance', label: 'World State Advance', group: 'World',
    description: 'Advances world state and narrative events when the party takes a long rest. Runs in the background, not time-critical.',
  },
  // ── Combat ──
  {
    id: 'combatNarration', label: 'Combat Narration', group: 'Combat',
    description: 'Attack and spell-save flavour text. Fires on every hit mid-combat — favor a fast model so turns don’t stall.',
  },
  {
    id: 'encounterGeneration', label: 'Encounter Generation', group: 'Combat',
    description: 'Generates the enemy roster when combat starts, from recent chat and available nemeses. Runs once per encounter, before the fight begins — a beat of latency here is fine.',
  },
  {
    id: 'combatSides', label: 'Combat Sides', group: 'Combat',
    description: 'Picks which side a creature fights on when it joins a fight without one already named at generation (creatures from older dungeons and saves). A small, fast model is enough. Unassigned, it uses the Action Classifier’s model; with neither, the creature joins the side already fighting.',
  },
  {
    id: 'improvisedResolution', label: 'Improvised Resolution', group: 'Combat',
    description: 'Resolves freeform player actions mid-combat that don’t match a scripted action (e.g. "I shove him into the pit"). Needs strong reasoning to judge outcomes fairly, but still fires mid-turn.',
  },
  // ── Compendium ──
  {
    id: 'compendium', label: 'Compendium Ingestion', group: 'Compendium',
    description: 'Parses uploaded adventure modules into structured NPCs, creatures, factions, and locations. Runs once per upload in the background — a slower, thorough model works well here.',
  },
  // ── Voice ──
  {
    id: 'dmNarration', label: 'DM Narration', group: 'Voice',
    description: 'Reads the Virtual DM’s messages aloud as they arrive in chat, like a storyteller reading from a book.',
  },
  {
    id: 'combatVoice', label: 'Combat Narration', group: 'Voice',
    description: 'Reads “joins the fight!” announcements and the post-fight aftermath aloud. Per-hit flavour lines (hits, misses, spell saves) stay text-only.',
  },
  {
    id: 'dungeonRoomVoice', label: 'Dungeon Room Text', group: 'Voice',
    description: 'Reads a dungeon room’s description aloud the first time the party steps into it.',
  },
  {
    id: 'storyboardVoice', label: 'Storyboard Captions', group: 'Voice',
    description: 'Reads each storyboard slide’s caption aloud as it appears — the session cold-open and any backstory replay.',
  },
  {
    id: 'backstoryVoice', label: 'Backstory Read-Aloud', group: 'Voice',
    description: 'Adds a Read Backstory button to character sheets that reads the whole backstory aloud.',
  },
  // ── Images ──
  {
    id: 'tilesets', label: 'Dungeon Tilesets', group: 'Images',
    description: 'When a dungeon’s theme has no matching tileset, one is generated before the dungeon loads. Unticked, it falls back to the default look.',
  },
  {
    id: 'storyboardImages', label: 'Storyboards', group: 'Images',
    description: 'A finished character’s backstory becomes an opening storyboard, and every new campaign gets one for its world (dungeon crawls: the scenario). They play as one slideshow the first time anyone starts the session.',
  },
  {
    id: 'bestiaryPortraits', label: 'Bestiary Portraits', group: 'Images',
    description: 'A creature a dungeon introduces with no portrait yet gets one, reused for every future encounter.',
  },
  {
    id: 'propImages', label: 'Dungeon Prop Sprites', group: 'Images',
    description: 'A decorative prop a dungeon introduces with no sprite yet gets one, reused for every future dungeon.',
  },
  {
    id: 'coverArt', label: 'Cover Art', group: 'Images',
    description: 'Development only: new campaigns and dungeon crawls get a cover image (title and theme) for the game list and lobby.',
  },
  {
    id: 'itemIcons', label: 'Item Icons', group: 'Images',
    description: 'The chain the admin Create Icons button draws with. Unticked everywhere, the button uses OpenAI’s default model.',
  },
  {
    id: 'npcFaces', label: 'NPC Face Sets', group: 'Images',
    description: 'The chain the admin Faces page draws with — needs a card that can do transparent backgrounds. Unticked everywhere, it uses OpenAI’s default model.',
  },
];

function featureGroups(type: WorkflowType) {
  const features = AI_FEATURES.filter(f => workflowTypeOf(f.id) === type);
  return [...new Set(features.map(f => f.group))].map(group => ({ group, features: features.filter(f => f.group === group) }));
}

// Audio models aren't in the /api/models catalog (that's the LLM list); only one TTS model is supported.
const OPENAI_VOICES: readonly string[] = OPENAI_TTS_VOICES;
type NpcGender = 'male' | 'female';
const NPC_GENDERS: { id: NpcGender; label: string }[] = [{ id: 'male', label: 'Masculine NPC Voices' }, { id: 'female', label: 'Feminine NPC Voices' }];
const sameVoiceSource = (a: VoiceTier, b: VoiceTier | undefined) =>
  a.provider === b?.provider && (a.provider !== 'customProvider' || (b.provider === 'customProvider' && a.providerId === b.providerId));

const DEFAULT_OPENAI_VOICE: VoiceTier = { provider: 'openai', model: 'gpt-4o-mini-tts', voice: 'cedar' };
const DEFAULT_CUSTOM_VOICE: CustomVoice = { provider: 'custom', host: '', endpoint: '', textAttribute: 'text', voiceAttribute: 'voice', voiceName: '' };

const CUSTOM_FIELDS: { key: Exclude<keyof CustomVoice, 'provider'>; placeholder: string }[] = [
  { key: 'host', placeholder: 'Host (http://localhost:8880)' },
  { key: 'endpoint', placeholder: 'Endpoint (/v1/tts)' },
  { key: 'textAttribute', placeholder: 'Text attribute (text)' },
  { key: 'voiceAttribute', placeholder: 'Voice attribute (voice)' },
  { key: 'voiceName', placeholder: 'Voice name' },
];

// A Custom Providers entry shares the provider <select> with the built-ins, told apart by this prefix.
const CP = 'cp:';

const WORKFLOW_TYPES: { id: WorkflowType; label: string }[] = [
  { id: 'text', label: 'Text' },
  { id: 'audio', label: 'Audio' },
  { id: 'image', label: 'Image' },
];

const EFFORT_LEVELS: { id: ReasoningEffort; label: string }[] = [
  { id: 'low', label: 'Low' },
  { id: 'medium', label: 'Medium' },
  { id: 'high', label: 'High' },
  { id: 'maximum', label: 'Maximum' },
];

function supportsEffort(catalog: ModelCatalog, provider: StoryProvider, model: string): boolean {
  return catalog.find(p => p.id === provider)?.models.find(m => m.id === model)?.supportsEffort ?? false;
}

function newWorkflow(type: WorkflowType): AiWorkflow {
  const base = { id: genId(), name: type === 'audio' ? 'New Voice' : 'New Workflow', enabled: true };
  if (type === 'image') return { ...base, type, models: [{ provider: 'openai', model: 'gpt-image-2' }], features: [] };
  return type === 'audio' ? { ...base, type, voices: [], features: [] } : { ...base, type, models: [], features: [] };
}

type NodeStatus = 'neutral' | 'testing' | 'ok' | 'fail';

export default function AiWorkflowsPage({ adminToken, onHome, onOpenCustomProviders }: Props) {
  const storyProviders = useModelCatalog();
  const [saved, setSaved] = useState<AppConfig | null>(null);
  const [draft, setDraft] = useState<AiWorkflow[]>([]);
  const [type, setType] = useState<WorkflowType>('text');
  const [selectedId, setSelectedId] = useState('');
  const [previewing, setPreviewing] = useState(false);
  const [statuses, setStatuses] = useState<NodeStatus[]>([]);
  const [testing, setTesting] = useState(false);
  const [summary, setSummary] = useState('');
  const [keysOpen, setKeysOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const discardRef = useRef<HTMLDialogElement>(null);
  // Discard confirm is shared by Cancel and Custom Providers — this is where it leads.
  const [leaveTo, setLeaveTo] = useState<() => void>(() => onHome);
  // Custom providers are LAN servers — the SaaS build never offers them.
  const { platform } = useAppMeta();

  useEffect(() => {
    fetch(`${API}/api/config`)
      .then(r => r.json() as Promise<AppConfig>)
      .then(c => {
        setSaved(c);
        setDraft(c.workflows);
        setSelectedId(c.workflows.find(w => w.type === 'text')?.id ?? '');
      })
      .catch(() => setError('Failed to load settings.'));
  }, []);

  const dirty = !!saved && JSON.stringify(draft) !== JSON.stringify(saved.workflows);
  const customProviders = saved?.customProviders ?? [];
  const hasOpenAIKey = !!saved?.apiKeys.openai;

  function leave(to: () => void) {
    if (!dirty) { to(); return; }
    setLeaveTo(() => to);
    discardRef.current?.showModal();
  }

  async function handleSave() {
    if (!saved) return;
    setSaving(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) },
        body: JSON.stringify({ ...saved, workflows: draft }),
      });
      if (!r.ok) {
        const reason = r.status === 400 ? ((await r.json().catch(() => ({}))) as { error?: string }).error : undefined;
        setError(r.status === 401 ? 'Admin login expired, log in again — changes were not saved.' : reason ? `Not saved: ${reason}` : 'Failed to save workflows.');
        return;
      }
      onHome();
    } catch {
      setError('Failed to save workflows.');
    } finally {
      setSaving(false);
    }
  }

  const visible = draft.filter(w => w.type === type);
  const textProviders = customProviders.filter(p => p.type === 'text');
  const audioProviders = customProviders.filter(p => p.type === 'audio');
  const imageProviders = customProviders.filter(p => p.type === 'image');
  const selected = visible.find(w => w.id === selectedId);

  function updateSelected(fn: (w: AiWorkflow) => AiWorkflow) {
    setDraft(d => d.map(w => w.id === selectedId ? fn(w) : w));
  }

  // Model-chain edits only ever touch a text workflow — an audio one has no chain to edit.
  function updateText(fn: (w: TextWorkflow) => TextWorkflow) {
    updateSelected(w => w.type === 'text' ? fn(w) : w);
  }

  function updateAudio(fn: (w: AudioWorkflow) => AudioWorkflow) {
    updateSelected(w => w.type === 'audio' ? fn(w) : w);
  }

  function switchType(next: WorkflowType) {
    setType(next);
    selectWorkflow(draft.find(w => w.type === next)?.id ?? '');
  }

  function selectWorkflow(id: string) {
    setSelectedId(id);
    setStatuses([]);
    setSummary('');
  }

  function handleNewWorkflow() {
    const w = newWorkflow(type);
    setDraft(d => [...d, w]);
    selectWorkflow(w.id);
  }

  function handleDeleteWorkflow() {
    const remaining = draft.filter(w => w.id !== selectedId);
    setDraft(remaining);
    selectWorkflow(remaining.find(w => w.type === type)?.id ?? '');
  }

  function toggleEnabled() {
    updateSelected(w => ({ ...w, enabled: !w.enabled }));
  }

  function toggleFeature(feature: AiFeature) {
    const features = (w: AiWorkflow) => w.features as AiFeature[];
    setDraft(d => d.map(w => {
      if (w.id === selectedId) {
        if (workflowTypeOf(feature) !== w.type) return w;
        const has = features(w).includes(feature);
        return { ...w, features: has ? features(w).filter(f => f !== feature) : [...features(w), feature] } as AiWorkflow;
      }
      return { ...w, features: features(w).filter(f => f !== feature) } as AiWorkflow;
    }));
  }

  // NPC voice names belong to one provider, so switching provider clears them.
  function setVoice(voice: VoiceTier | null) {
    updateAudio(({ npcVoices, ...w }) => ({ ...w, voices: voice ? [voice] : [], ...(voice && npcVoices && sameVoiceSource(voice, w.voices[0]) ? { npcVoices } : {}) }));
  }

  function setNpcVoices(gender: NpcGender, names: string[]) {
    updateAudio(w => ({ ...w, npcVoices: { male: [], female: [], ...w.npcVoices, [gender]: names } }));
  }

  async function handlePreview(voice: VoiceTier) {
    setPreviewing(true);
    await previewVoice(voice, adminToken);
    setPreviewing(false);
  }

  function addNode() {
    const first = storyProviders[0]!;
    const model = first.models[0]!.id;
    updateText(w => ({ ...w, models: [...w.models, { provider: first.id, model, ...(supportsEffort(storyProviders, first.id, model) ? { effort: 'high' as ReasoningEffort } : {}) }] }));
    setStatuses(s => [...s, 'neutral']);
    setSummary('');
  }

  function removeNode(index: number) {
    updateText(w => ({ ...w, models: w.models.filter((_, i) => i !== index) }));
    setStatuses(s => s.filter((_, i) => i !== index));
    setSummary('');
  }

  // Swaps node `index` with its neighbour one step left (-1) or right (+1); statuses follow their node.
  // The arrows only render when that neighbour exists, so both `!` lookups are in range.
  function moveNode(index: number, dir: -1 | 1) {
    const swap = <T,>(list: T[]) => list.map((x, i) => i === index ? list[index + dir]! : i === index + dir ? list[index]! : x);
    updateText(w => ({ ...w, models: swap(w.models) }));
    setStatuses(s => s.length > Math.max(index, index + dir) ? swap(s) : s);
  }

  function updateProvider(index: number, provider: StoryProvider) {
    const models = storyProviders.find(p => p.id === provider)?.models ?? [];
    const model = models[0]?.id ?? '';
    updateText(w => ({
      ...w,
      models: w.models.map((node, i) => i === index
        ? { provider, model, ...(supportsEffort(storyProviders, provider, model) ? { effort: 'high' as ReasoningEffort } : {}) }
        : node),
    }));
    setSummary('');
  }

  function selectProvider(index: number, value: string) {
    if (!value.startsWith(CP)) { updateProvider(index, value as StoryProvider); return; }
    const cp = textProviders.find(p => CP + p.id === value);
    const node: ModelTier = { provider: 'customProvider', providerId: value.slice(CP.length), model: cp?.models[0] ?? '' };
    updateText(w => ({ ...w, models: w.models.map((n, i) => i === index ? node : n) }));
    setSummary('');
  }

  function selectVoiceProvider(value: string) {
    const cp = audioProviders.find(p => CP + p.id === value);
    if (cp) setVoice({ provider: 'customProvider', providerId: cp.id, voice: cp.voices[0] ?? '' });
    else setVoice(value === 'browser' ? { provider: 'browser' } : value === 'custom' ? DEFAULT_CUSTOM_VOICE : DEFAULT_OPENAI_VOICE);
  }

  function updateModel(index: number, model: string) {
    updateText(w => ({
      ...w,
      models: w.models.map((node, i) => {
        if (i !== index) return node;
        if (!supportsEffort(storyProviders, node.provider, model)) {
          const { effort: _effort, ...rest } = node;
          return { ...rest, model };
        }
        return { ...node, model, effort: node.effort ?? 'high' };
      }),
    }));
    setSummary('');
  }

  function updateEffort(index: number, effort: ReasoningEffort) {
    updateText(w => ({ ...w, models: w.models.map((node, i) => i === index ? { ...node, effort } : node) }));
    setSummary('');
  }

  function updateBaseUrl(index: number, baseUrl: string) {
    updateText(w => ({ ...w, models: w.models.map((node, i) => i === index ? { ...node, baseUrl } : node) }));
    setSummary('');
  }

  function updateApiKey(index: number, apiKey: string) {
    updateText(w => ({ ...w, models: w.models.map((node, i) => i === index ? { ...node, apiKey } : node) }));
    setSummary('');
  }

  function updateTimeout(index: number, value: string) {
    const timeoutSeconds = value === '' ? undefined : Math.max(1, Number(value));
    updateText(w => ({
      ...w,
      models: w.models.map((node, i) => {
        if (i !== index) return node;
        if (timeoutSeconds === undefined) { const { timeoutSeconds: _t, ...rest } = node; return rest; }
        return { ...node, timeoutSeconds };
      }),
    }));
    setSummary('');
  }

  async function handleTest() {
    const chain: ModelTier[] = selected?.type === 'text' ? selected.models : [];
    if (!chain.length) return;
    setTesting(true);
    setStatuses(chain.map(() => 'testing'));
    setSummary('');
    try {
      const res = await fetch(`${API}/api/config/test-chain`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain }),
      });
      const { results } = await res.json() as { results: ('ok' | 'fail')[] };
      setStatuses(results);
      const failed = chain.filter((_, i) => results[i] === 'fail');
      setSummary(failed.length
        ? `${failed.length} of ${chain.length} model${chain.length === 1 ? '' : 's'} failed: ${failed.map(n => n.model).join(', ')}`
        : 'All models connected');
    } catch {
      setStatuses(chain.map(() => 'fail'));
      setSummary('Test request failed');
    } finally {
      setTesting(false);
    }
  }

  function ownerOf(feature: AiFeature): AiWorkflow | undefined {
    return draft.find(w => w.id !== selectedId && (w.features as AiFeature[]).includes(feature));
  }

  const voice = selected?.type === 'audio' ? selected.voices[0] : undefined;
  // The names an NPC voice can be picked from; null = typed freely (an inline Custom voice), [] = browser speech has none.
  const npcVoiceOptions = voice?.provider === 'openai' ? OPENAI_VOICES
    : voice?.provider === 'customProvider' ? audioProviders.find(p => p.id === voice.providerId)?.voices ?? []
    : voice?.provider === 'custom' ? null : [];

  const actions = (
    <>
      <Button variant="outline" color="secondary" onClick={() => setKeysOpen(true)}>API Keys</Button>
      {platform !== 'web' && <Button variant="outline" color="secondary" onClick={() => leave(onOpenCustomProviders)}>Custom Providers</Button>}
      <Button variant="outline" color="secondary" onClick={() => leave(onHome)}>Cancel</Button>
      <Button onClick={() => void handleSave()} disabled={!saved || saving}>{saving ? 'Saving…' : 'Save'}</Button>
    </>
  );

  return (
    <AdminPageShell title="AI Workflows" onHome={() => leave(onHome)} actions={actions}>
      <p className="modal-hint plot-hook-intro">
        Configure named workflows, each with its own model chain, and assign which AI features each one handles.
      </p>
      {error && <p className="admin-error">{error}</p>}

      <div className="admin-table-card admin-table-card--form">
      <div className="workflow-status-row">
        {WORKFLOW_TYPES.map(t => (
          <Button key={t.id} variant={type === t.id ? 'fill' : 'outline'} color="secondary" onClick={() => switchType(t.id)}>
            {t.label}
          </Button>
        ))}
      </div>

      <div className="workflow-select-row">
        <select
          className="modal-select workflow-select"
          value={selectedId}
          onChange={e => selectWorkflow(e.target.value)}
        >
          {!visible.length && <option value="">No {type} workflows</option>}
          {visible.map(w => <option key={w.id} value={w.id}>{w.enabled ? w.name : `${w.name} (disabled)`}</option>)}
        </select>
        <input
          className="modal-input workflow-name-input"
          type="text"
          value={selected?.name ?? ''}
          onChange={e => updateSelected(w => ({ ...w, name: e.target.value }))}
          placeholder="Workflow name"
        />
        <Button variant="outline" color="secondary" onClick={handleNewWorkflow}>New {WORKFLOW_TYPES.find(t => t.id === type)?.label} Workflow</Button>
      </div>

      {selected && (
        <>
          <div className="workflow-status-row">
            <span className={`workflow-pip ${selected.enabled ? 'workflow-pip--active' : 'workflow-pip--disabled'}`} />
            <span className="workflow-status-label">{selected.enabled ? 'Active' : 'Disabled'}</span>
            <Button variant="outline" color="secondary" onClick={toggleEnabled}>
              {selected.enabled ? 'Disable' : 'Enable'}
            </Button>
            <Button variant="outline" color="secondary" className="btn-delete-workflow" onClick={handleDeleteWorkflow}>
              Delete
            </Button>
          </div>

          {selected.type === 'text' && (<>
          <div className="chain-row">
            {selected.models.map((node, i) => {
              const provider = storyProviders.find(p => p.id === node.provider) ?? storyProviders[0]!;
              return (
                <div className="chain-node-wrap" key={i}>
                  <div className={`chain-node chain-node--${statuses[i] ?? 'neutral'}`}>
                    <div className="chain-node-move">
                      {i > 0 && <Button variant="ghost" aria-label="Move left" onClick={() => moveNode(i, -1)}>‹</Button>}
                      {i < selected.models.length - 1 && <Button variant="ghost" aria-label="Move right" onClick={() => moveNode(i, 1)}>›</Button>}
                    </div>
                    <select
                      className="modal-select chain-node-select"
                      value={node.provider === 'customProvider' ? CP + node.providerId : node.provider}
                      onChange={e => selectProvider(i, e.target.value)}
                    >
                      {storyProviders.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                      <option value="custom">Custom (OpenAI-compatible)</option>
                      {textProviders.map(p => <option key={p.id} value={CP + p.id}>{p.name}</option>)}
                    </select>
                    {node.provider === 'customProvider' ? (
                      <select
                        className="modal-select chain-node-select"
                        value={node.model}
                        onChange={e => updateModel(i, e.target.value)}
                      >
                        {(textProviders.find(p => p.id === node.providerId)?.models ?? [node.model]).map(m => <option key={m} value={m}>{m}</option>)}
                      </select>
                    ) : node.provider === 'custom' ? (<>
                      <input
                        className="modal-input chain-node-select"
                        placeholder="Base URL (http://192.168.0.118:3000)"
                        value={node.baseUrl ?? ''}
                        onChange={e => updateBaseUrl(i, e.target.value)}
                      />
                      <input
                        className="modal-input chain-node-select"
                        placeholder="Model (openai/gpt-oss-20b)"
                        value={node.model}
                        onChange={e => updateModel(i, e.target.value)}
                      />
                      <input
                        className="modal-input chain-node-select"
                        placeholder="API key (local)"
                        value={node.apiKey ?? ''}
                        onChange={e => updateApiKey(i, e.target.value)}
                      />
                    </>) : (
                      <select
                        className="modal-select chain-node-select"
                        value={node.model}
                        onChange={e => updateModel(i, e.target.value)}
                      >
                        {provider.models.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
                      </select>
                    )}
                    {supportsEffort(storyProviders, node.provider, node.model) && (
                      <select
                        className="modal-select chain-node-select"
                        value={node.effort ?? 'high'}
                        onChange={e => updateEffort(i, e.target.value as ReasoningEffort)}
                      >
                        {EFFORT_LEVELS.map(l => <option key={l.id} value={l.id}>{l.label}</option>)}
                      </select>
                    )}
                    <Tooltip text="Timeout in seconds — empty means no timeout"><input
                      className="modal-input chain-node-timeout"
                      type="number"
                      min={1}
                      placeholder="No timeout"
                      value={node.timeoutSeconds ?? ''}
                      onChange={e => updateTimeout(i, e.target.value)}
                    /></Tooltip>
                    <Button variant="outline" color="danger" size="sm" className="chain-node-remove" onClick={() => removeNode(i)}>Remove</Button>
                  </div>
                  <div className="chain-connector" />
                </div>
              );
            })}

            <Button variant="ghost" className="chain-node chain-node--empty" onClick={addNode}>
              <span className="chain-node-plus">+</span>
              <span>Add Model</span>
            </Button>
          </div>

          <div className="chain-test-row">
            <Button variant="ghost" className="btn-test" onClick={() => void handleTest()} disabled={testing || !selected.models.length}>
              {testing ? 'Testing…' : 'Test Connections'}
            </Button>
            {summary && <span className="chain-summary">{summary}</span>}
          </div>
          </>)}

          {selected.type === 'audio' && (<>
          <div className="chain-row">
            {voice ? (
              <div className="chain-node-wrap">
                <div className="chain-node chain-node--neutral">
                  <select
                    className="modal-select chain-node-select"
                    value={voice.provider === 'customProvider' ? CP + voice.providerId : voice.provider}
                    onChange={e => selectVoiceProvider(e.target.value)}
                  >
                    <option value="openai">OpenAI (gpt-4o-mini-tts)</option>
                    <option value="browser">Browser Speech (Free)</option>
                    <option value="custom">Custom</option>
                    {audioProviders.map(p => <option key={p.id} value={CP + p.id}>{p.name}</option>)}
                  </select>
                  {voice.provider === 'customProvider' && (
                    <select
                      className="modal-select chain-node-select"
                      value={voice.voice}
                      onChange={e => setVoice({ ...voice, voice: e.target.value })}
                    >
                      {(audioProviders.find(p => p.id === voice.providerId)?.voices ?? [voice.voice]).map(v => <option key={v} value={v}>{v}</option>)}
                    </select>
                  )}
                  {voice.provider === 'custom' && CUSTOM_FIELDS.map(({ key, placeholder }) => (
                    <input
                      key={key}
                      className="modal-input chain-node-select"
                      aria-label={placeholder}
                      placeholder={placeholder}
                      value={voice[key]}
                      onChange={e => setVoice({ ...voice, [key]: e.target.value })}
                    />
                  ))}
                  {voice.provider === 'openai' && (
                    <select
                      className="modal-select chain-node-select"
                      value={voice.voice}
                      onChange={e => setVoice({ ...voice, voice: e.target.value })}
                    >
                      {OPENAI_VOICES.map(v => <option key={v} value={v}>{v[0]!.toUpperCase() + v.slice(1)}</option>)}
                    </select>
                  )}
                  <Button variant="outline" color="danger" size="sm" className="chain-node-remove" onClick={() => setVoice(null)}>Remove</Button>
                </div>
              </div>
            ) : (
              <Button variant="ghost" className="chain-node chain-node--empty" onClick={() => setVoice(DEFAULT_OPENAI_VOICE)}>
                <span className="chain-node-plus">+</span>
                <span>Add Voice</span>
              </Button>
            )}
          </div>

          <div className="chain-test-row">
            <Button
              variant="ghost"
              className="btn-test"
              onClick={() => voice && void handlePreview(voice)}
              disabled={previewing || !voice || (voice.provider === 'openai' && !hasOpenAIKey) || (voice.provider === 'custom' && !voice.host.trim())}
            >
              {previewing ? '▶ Playing…' : '▶ Preview'}
            </Button>
            {voice?.provider === 'openai' && !hasOpenAIKey && <span className="chain-summary">Save an OpenAI API key first — OpenAI voices stay silent without one.</span>}
          </div>

          {selected.type === 'audio' && voice && npcVoiceOptions?.length !== 0 && (
            <div className="feature-groups-grid">
              {NPC_GENDERS.map(({ id, label }) => {
                const chosen = selected.npcVoices?.[id] ?? [];
                const unused = (npcVoiceOptions ?? []).filter(o => !chosen.includes(o));
                return (
                  <div key={id} className="feature-group">
                    <h4 className="feature-group-title">{label}</h4>
                    <span className="chain-summary">An NPC the DM speaks as gets one of these at random. None = the narrator's voice.</span>
                    {chosen.map((v, i) => {
                      const replace = (next: string) => setNpcVoices(id, chosen.map((c, j) => j === i ? next : c));
                      return (
                        <div key={i} className="npc-voice-row">
                          {npcVoiceOptions ? (
                            <select className="modal-select npc-voice-field" aria-label={label} value={v} onChange={e => replace(e.target.value)}>
                              {npcVoiceOptions.filter(o => o === v || !chosen.includes(o)).map(o => <option key={o} value={o}>{o}</option>)}
                            </select>
                          ) : (
                            <input className="modal-input npc-voice-field" aria-label={label} placeholder="Voice name" value={v} onChange={e => replace(e.target.value)} />
                          )}
                          <Button variant="outline" color="danger" size="sm" onClick={() => setNpcVoices(id, chosen.filter((_, j) => j !== i))}>Remove</Button>
                        </div>
                      );
                    })}
                    <Button
                      variant="outline"
                      color="secondary"
                      size="sm"
                      className="npc-voice-add"
                      aria-label={`Add to ${label}`}
                      disabled={!!npcVoiceOptions && !unused.length}
                      onClick={() => setNpcVoices(id, [...chosen, unused[0] ?? ''])}
                    >
                      Add
                    </Button>
                  </div>
                );
              })}
            </div>
          )}
          </>)}

          {selected.type === 'image' && (
            <ImageChainEditor
              key={selected.id}
              models={selected.models}
              providers={imageProviders}
              hasOpenAIKey={hasOpenAIKey}
              onChange={models => updateSelected(w => w.type === 'image' ? { ...w, models } : w)}
            />
          )}

          <div className="feature-groups-grid">
            {featureGroups(selected.type).map(({ group, features }) => (
              <div key={group} className="feature-group">
                <h4 className="feature-group-title">{group}</h4>
                {features.map(f => {
                  const owner = ownerOf(f.id);
                  const checked = (selected.features as AiFeature[]).includes(f.id);
                  return (
                    <Tooltip as="label" text={f.description} key={f.id} className={`feature-checkbox ${owner ? 'feature-checkbox--claimed' : ''}`}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!!owner}
                        onChange={() => toggleFeature(f.id)}
                      />
                      <span>{f.label}</span>
                      {owner && <span className="feature-checkbox-owner">claimed by {owner.name}</span>}
                    </Tooltip>
                  );
                })}
              </div>
            ))}
          </div>
        </>
      )}
      </div>

      <dialog ref={discardRef} className="modal">
        <h2 className="modal-title">Discard changes?</h2>
        <p className="modal-body-text">You have unsaved workflow changes. Discard them?</p>
        <div className="modal-actions">
          <Button variant="outline" color="secondary" onClick={() => discardRef.current?.close()}>Keep editing</Button>
          <Button onClick={() => { discardRef.current?.close(); leaveTo(); }}>Discard</Button>
        </div>
      </dialog>

      {saved && (
        <ApiKeysSidebar
          open={keysOpen}
          adminToken={adminToken}
          config={saved}
          onClose={() => setKeysOpen(false)}
          onSaved={c => { setSaved(c); setKeysOpen(false); }}
        />
      )}
    </AdminPageShell>
  );
}
