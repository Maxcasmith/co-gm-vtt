import { useRef, useState } from 'react';
import type { CompendiumMeta, CrawlCombat, GmState, PuzzleDifficulty, SavedAdventureMeta, WorldConcept } from 'shared';
import { AI_GROUPS_OFF } from 'shared';
import { Button } from '../components/Button/Button.tsx';
import { Journey } from '../components/Journey/Journey.tsx';
import ChooseSourceStep, { type Choice } from './ChooseSourceStep.tsx';
import PromptsStep from './PromptsStep.tsx';
import ConceptsStep from './ConceptsStep.tsx';
import TitleStep from './TitleStep.tsx';
import NameStep from './NameStep.tsx';
import GeneratingStep from './GeneratingStep.tsx';
import ModeStep, { type GameMode } from './ModeStep.tsx';
import CoGmNameStep from './CoGmNameStep.tsx';
import AiSections from '../coGm/AiSections.tsx';
import { passwordsMismatch } from './passwordUtils.ts';
import { useAppMeta } from '../AppMetaContext.tsx';
import { credentialsFor } from '../sessionControl.ts';
import '../app.css';

const API = `http://${window.location.hostname}:3001`;

type Step = 'mode' | 'choose' | 'prompts' | 'concepts' | 'title' | 'name' | 'gmName' | 'gmAi' | 'generating';
type Source = 'new' | 'module' | 'adventure';

// Which rail entries show depends on the path taken: a fresh campaign goes through concepts
// then a rename step, a dungeon crawl skips concepts (matches the 'prompts' handler's own
// branch) but still gets the rename step, module/adventure skip straight to naming.
// A co-GM game is named, given its AI switches and made at once: there is nothing to generate.
function railStepsFor(mode: GameMode | null, source: Source, campaignType: 'campaign' | 'dungeon-crawl'): Step[] {
  if (mode === 'co-gm') return ['mode', 'gmName', 'gmAi', 'generating'];
  if (source === 'new') {
    return campaignType === 'campaign'
      ? ['mode', 'choose', 'prompts', 'concepts', 'title', 'generating']
      : ['mode', 'choose', 'prompts', 'title', 'generating'];
  }
  return ['mode', 'choose', 'name', 'generating'];
}

function cacheKey(tags: string[]) { return [...tags].sort().join('|'); }

// Web hands off tags via ?tags=a,b,c when redirecting a logged-in cloud user straight into
// this page — cross-origin, so a URL param is the only handoff channel that survives the navigation.
function tagsFromQuery(): string[] {
  const raw = new URLSearchParams(window.location.search).get('tags');
  if (!raw) return [];
  return raw.split(',').map(t => t.trim()).filter(Boolean);
}

export default function CreateCampaignPage() {
  // The login cookie rides along on the web, so the api records this account as the game's owner (api gameOwner.ts).
  const credentials = credentialsFor(useAppMeta().platform);
  const conceptsCache = useRef<Map<string, WorldConcept[]>>(new Map());
  const initialTags = tagsFromQuery();

  // A ?tags= hand-off is a full-AI game already described: straight to the prompts.
  const [step, setStep] = useState<Step>(initialTags.length ? 'prompts' : 'mode');
  const [mode, setMode] = useState<GameMode | null>(initialTags.length ? 'full-ai' : null);
  const [gmAi, setGmAi] = useState<GmState>({ ai: AI_GROUPS_OFF, aiOff: [], vdmTagged: false });
  const [choice, setChoice] = useState<Choice | null>(initialTags.length ? { kind: 'type', type: 'campaign' } : null);
  const [source, setSource] = useState<Source>('new');
  const [campaignType, setCampaignType] = useState<'campaign' | 'dungeon-crawl'>('campaign');
  const [combat, setCombat] = useState<CrawlCombat>('medium');
  const [puzzleDifficulty, setPuzzleDifficulty] = useState<PuzzleDifficulty>('medium');
  const [tags, setTags] = useState<string[]>(initialTags);
  const [loadingConcepts, setLoadingConcepts] = useState(false);
  const [concepts, setConcepts] = useState<WorldConcept[]>([]);
  const [selectedConcept, setSelectedConcept] = useState<WorldConcept | null>(null);
  const [selectedModule, setSelectedModule] = useState<CompendiumMeta | null>(null);
  const [selectedAdventure, setSelectedAdventure] = useState<SavedAdventureMeta | null>(null);
  const [campaignName, setCampaignName] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [progressLines, setProgressLines] = useState<string[]>([]);
  const [rawOutput, setRawOutput] = useState('');
  const [done, setDone] = useState(false);
  const [campaignId, setCampaignId] = useState('');
  const [error, setError] = useState('');

  async function generateConcepts(force = false) {
    if (!tags.length) return;

    const key = cacheKey(tags);
    if (!force) {
      const cached = conceptsCache.current.get(key);
      if (cached) { setConcepts(cached); setSelectedConcept(cached[0] ?? null); setStep('concepts'); return; }
    }
    setLoadingConcepts(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/campaigns/concepts`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags, type: campaignType }),
      });
      const data = await r.json() as WorldConcept[] | { error: string };
      if ('error' in data) throw new Error(data.error);
      conceptsCache.current.set(key, data);
      setConcepts(data);
      setSelectedConcept(data[0] ?? null);
      setStep('concepts');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate concepts');
    } finally {
      setLoadingConcepts(false);
    }
  }

  function refreshConcepts() {
    conceptsCache.current.delete(cacheKey(tags));
    void generateConcepts(true);
  }

  // Best-effort: the campaign already exists by the time this runs, so a failure here shouldn't
  // block "done" — it just means the game stays unprotected until set from Game Settings.
  async function applyGamePassword(newCampaignId: string) {
    if (!password) return;
    try {
      await fetch(`${API}/api/campaigns/${newCampaignId}/game-password`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gamePassword: password }),
      });
    } catch {
      setError('Campaign created, but the password could not be set — set one from Game Settings.');
    }
  }

  async function generate() {
    const concept = selectedConcept;
    if (!concept) return;
    setStep('generating');
    setProgressLines([]);
    setRawOutput('');
    setDone(false);
    setError('');

    try {
      const res = await fetch(`${API}/api/campaigns/generate`, {
        method: 'POST',
        credentials,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tags, concept, name: campaignName, type: campaignType, combat, puzzleDifficulty }),
      });

      // Created at once and generated in the background — the dot on its tile shows how far it's got.
      const body = await res.json() as { id?: string; error?: string };
      if (!res.ok || !body.id) { setError(body.error ?? 'Generation failed'); return; }
      setCampaignId(body.id);
      await applyGamePassword(body.id);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed');
    }
  }

  async function createFromModule() {
    if (!selectedModule || !campaignName) return;
    setStep('generating');
    setProgressLines([]);
    setDone(false);
    setError('');

    try {
      const res = await fetch(`${API}/api/campaigns/from-module`, {
        method: 'POST',
        credentials,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adventureSlug: selectedModule.slug, campaignName }),
      });

      const reader = res.body!.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done: streamDone, value } = await reader.read();
        if (streamDone) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const evt = JSON.parse(line.slice(6)) as { type: string; id?: string; message?: string };
            if (evt.type === 'progress') {
              setProgressLines(l => [...l, evt.message ?? '']);
            } else if (evt.type === 'complete') {
              setCampaignId(evt.id ?? '');
              await applyGamePassword(evt.id ?? '');
              setDone(true);
            } else if (evt.type === 'error') {
              setError(evt.message ?? 'Failed to create campaign');
            }
          } catch { /* skip malformed */ }
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed');
    }
  }

  async function createFromAdventure() {
    if (!selectedAdventure || !campaignName) return;
    setStep('generating');
    setProgressLines(['Copying saved adventure…']);
    setDone(false);
    setError('');

    try {
      const res = await fetch(`${API}/api/campaigns/from-adventure`, {
        method: 'POST',
        credentials,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ adventureSlug: selectedAdventure.slug, campaignName }),
      });
      const data = await res.json() as { id?: string; error?: string };
      if (!res.ok || data.error) throw new Error(data.error ?? 'Failed to create campaign');
      setCampaignId(data.id ?? '');
      await applyGamePassword(data.id ?? '');
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed');
    } finally {
      /* noop */
    }
  }

  async function createCoGm() {
    setStep('generating');
    setProgressLines([]);
    setDone(false);
    setError('');
    try {
      const res = await fetch(`${API}/api/campaigns/co-gm`, {
        method: 'POST',
        credentials,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: campaignName, ai: gmAi.ai, aiOff: gmAi.aiOff }),
      });
      const body = await res.json() as { id?: string; error?: string };
      if (!res.ok || !body.id) { setError(body.error ?? 'Could not create the game'); return; }
      setCampaignId(body.id);
      await applyGamePassword(body.id);
      setDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection failed');
    }
  }

  function handleChoose(next: Choice) {
    setChoice(next);
  }

  async function handleNext() {
    if (step === 'mode') { setStep(mode === 'co-gm' ? 'gmName' : 'choose'); return; }
    if (step === 'gmName') { setStep('gmAi'); return; }
    if (step === 'gmAi') { await createCoGm(); return; }
    if (step === 'choose') {
      if (!choice) return;
      if (choice.kind === 'type') {
        setSource('new');
        setCampaignType(choice.type);
        setStep('prompts');
      } else if (choice.kind === 'module') {
        setSource('module');
        setSelectedModule(choice.module);
        setCampaignName('');
        setStep('name');
      } else {
        setSource('adventure');
        setSelectedAdventure(choice.adventure);
        setCampaignName('');
        setStep('name');
      }
      return;
    }
    if (step === 'prompts') {
      if (campaignType === 'dungeon-crawl') {
        // No concepts step for a dungeon crawl — synthesize the same placeholder concept the
        // concepts step would otherwise have produced, then go straight to naming it.
        setSelectedConcept({ name: tags[0] ?? 'Dungeon Crawl', description: tags.join(', ') });
        setCampaignName(tags[0] ?? 'Dungeon Crawl');
        setStep('title');
        return;
      }
      await generateConcepts();
      return;
    }
    if (step === 'concepts') {
      if (selectedConcept) setCampaignName(selectedConcept.name);
      setStep('title');
      return;
    }
    if (step === 'title') { await generate(); return; }
    if (step === 'name') {
      if (source === 'module') await createFromModule();
      else await createFromAdventure();
    }
  }

  const nextDisabled = {
    mode: mode === null,
    gmName: campaignName.trim() === '' || passwordsMismatch(password, confirmPassword),
    gmAi: false,
    choose: choice === null,
    prompts: tags.length === 0 || loadingConcepts,
    concepts: selectedConcept === null || loadingConcepts,
    title: campaignName.trim() === '' || passwordsMismatch(password, confirmPassword),
    name: campaignName.trim() === '' || passwordsMismatch(password, confirmPassword),
    generating: true,
  }[step];

  // Single source of truth for a step's heading — the rail shows the same text as that
  // step's own h1, so the two never drift out of sync.
  function titleFor(s: Step): string {
    switch (s) {
      case 'mode': return 'How Will You Run It?';
      case 'gmName': return 'Name Your Game';
      case 'gmAi': return 'Pick Your AI Help';
      case 'choose': return 'Start a New Game';
      case 'prompts': return campaignType === 'dungeon-crawl' ? 'Describe the Dungeon' : 'Describe Your World';
      case 'concepts': return 'Choose a World';
      case 'title': return campaignType === 'dungeon-crawl' ? 'Name Your Dungeon' : 'Name Your Campaign';
      case 'name':
        if (source === 'module' && selectedModule) return `Create ${selectedModule.name} Campaign`;
        if (source === 'adventure' && selectedAdventure) return `Play a Copy of ${selectedAdventure.name}`;
        return 'Name It';
      case 'generating':
        if (mode === 'co-gm') return done ? 'World Created' : 'Creating…';
        return done ? (source === 'new' ? 'Generation Started' : 'World Created') : source === 'new' ? 'Starting…' : 'Forging the World…';
    }
  }

  const railSteps = railStepsFor(mode, source, campaignType);
  const railIndex = railSteps.indexOf(step);
  // Hide steps ahead of where we are — the rail grows as you progress instead of pre-showing
  // the whole path (which would also be misleading before a path is even committed to).
  const visibleRailSteps = railSteps.slice(0, railIndex + 1);

  return (
    <Journey
      wordmark="Untitled AI VTT"
      steps={visibleRailSteps.map(s => ({ key: s, label: titleFor(s) }))}
      step={step}
      onStepChange={setStep}
      exitHref="/"
      cancelTitle="Cancel campaign creation?"
      // Locked once generation starts — backing out can't undo a campaign that's already being created.
      locked={step === 'generating'}
      actions={step === 'generating' ? (
        done ? (
          <Button navigate={`/${campaignId}/lobby`}>Enter the Lobby</Button>
        ) : error ? (
          <Button navigate="/create">Back to Create</Button>
        ) : (
          <Button disabled>Generating…</Button>
        )
      ) : (
        <Button onClick={() => void handleNext()} disabled={nextDisabled}>
          {loadingConcepts ? 'Generating…' : step === 'gmAi' ? 'Create Game' : 'Next'}
        </Button>
      )}
    >
      {step === 'mode' && <ModeStep title={titleFor('mode')} selected={mode} onChoose={setMode} />}

      {step === 'gmName' && (
        <CoGmNameStep
          title={titleFor('gmName')}
          name={campaignName}
          onNameChange={setCampaignName}
          password={password}
          onPasswordChange={setPassword}
          confirmPassword={confirmPassword}
          onConfirmPasswordChange={setConfirmPassword}
          onSubmit={() => void handleNext()}
        />
      )}

      {step === 'gmAi' && (
        <div className="create-step">
          <div className="modal-header">
            <h1 className="modal-title">{titleFor('gmAi')}</h1>
            <p className="modal-hint">All off makes a plain VTT. Open a section to pick its parts. Change any of these from the game at any time.</p>
          </div>
          <AiSections gm={gmAi}
            onSection={(group, on) => setGmAi(g => ({ ...g, ai: { ...g.ai, [group]: on } }))}
            onArea={(area, on) => setGmAi(g => { const off = (g.aiOff ?? []).filter(a => a !== area); return { ...g, aiOff: on ? off : [...off, area] }; })} />
        </div>
      )}

      {step === 'choose' && (
        <ChooseSourceStep
          title={titleFor('choose')}
          selected={choice}
          onChoose={handleChoose}
        />
      )}

      {step === 'prompts' && (
        <PromptsStep
          title={titleFor('prompts')}
          campaignType={campaignType}
          tags={tags}
          onTagsChange={setTags}
          combat={combat}
          onCombatChange={setCombat}
          puzzleDifficulty={puzzleDifficulty}
          onPuzzleDifficultyChange={setPuzzleDifficulty}
          error={error}
        />
      )}

      {step === 'concepts' && (
        <ConceptsStep
          title={titleFor('concepts')}
          concepts={concepts}
          selectedConcept={selectedConcept}
          onSelect={setSelectedConcept}
          onRefresh={refreshConcepts}
          loading={loadingConcepts}
        />
      )}

      {step === 'title' && (
        <TitleStep
          title={titleFor('title')}
          campaignType={campaignType}
          campaignName={campaignName}
          onCampaignNameChange={setCampaignName}
          password={password}
          onPasswordChange={setPassword}
          confirmPassword={confirmPassword}
          onConfirmPasswordChange={setConfirmPassword}
          onSubmit={() => void handleNext()}
        />
      )}

      {step === 'name' && source === 'module' && selectedModule && (
        <NameStep
          title={titleFor('name')}
          sourceType="module"
          entityCount={selectedModule.entityCount}
          campaignName={campaignName}
          onCampaignNameChange={setCampaignName}
          placeholder={selectedModule.name}
          password={password}
          onPasswordChange={setPassword}
          confirmPassword={confirmPassword}
          onConfirmPasswordChange={setConfirmPassword}
          onSubmit={() => void handleNext()}
        />
      )}

      {step === 'name' && source === 'adventure' && selectedAdventure && (
        <NameStep
          title={titleFor('name')}
          sourceType={selectedAdventure.sourceType}
          scenarioSynopsis={selectedAdventure.scenarioSynopsis}
          theme={selectedAdventure.theme}
          entityCount={selectedAdventure.entityCount}
          campaignName={campaignName}
          onCampaignNameChange={setCampaignName}
          placeholder={selectedAdventure.name}
          password={password}
          onPasswordChange={setPassword}
          confirmPassword={confirmPassword}
          onConfirmPasswordChange={setConfirmPassword}
          onSubmit={() => void handleNext()}
        />
      )}

      {step === 'generating' && mode === 'co-gm' && (
        <div className="create-step">
          <div className="modal-header"><h1 className="modal-title">{titleFor('generating')}</h1></div>
          {error && <p className="modal-error">{error}</p>}
          {done && (
            <p className="modal-success">
              <strong>{campaignId}</strong>: your empty world is ready. Head to the lobby and join as GM to start building it.
            </p>
          )}
        </div>
      )}

      {step === 'generating' && mode !== 'co-gm' && (
        <GeneratingStep
          title={titleFor('generating')}
          done={done}
          error={error}
          progressLines={progressLines}
          rawOutput={rawOutput}
          background={source === 'new' ? campaignType : null}
          campaignId={campaignId}
        />
      )}
    </Journey>
  );
}
