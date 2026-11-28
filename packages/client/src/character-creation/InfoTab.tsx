import { useEffect, useState } from 'react';
import { gameHeaders, gamePasswordFor } from '../login.ts';
import StoryboardMusicField from '../StoryboardMusicField.tsx';
import { Button } from '../components/Button/Button.tsx';
import { CHARACTER_GENDERS, characterVoiceOptions, type AiWorkflow } from 'shared';
import { sampleVoice } from '../narration.ts';
import { useCharacter } from './CharacterContext.tsx';
import TileGrid from './TileGrid.tsx';
import HelpBlock, { HelpText } from './HelpBlock.tsx';

const API = `http://${window.location.hostname}:3001`;

interface CheckResult { score: number; verdict: string; issues: string[]; suggestions: string[] }

// Read in the picked voice on Preview, one at random each time.
const SAMPLE_LINES = [
  'Well met, traveller. The road behind me was long, and the one ahead looks longer.',
  'Keep your blade close and your wits closer.',
  "I've heard that story before, but never told quite like that.",
  "Sit a while. The fire's warm, and I have questions of my own.",
  "Ready when you are. Let's see what this day brings.",
];

/** `showBackstory` off (dungeon crawls): gender and appearance only — backstory feeds campaign world lore. */
export default function InfoTab({ campaignId, showBackstory }: { campaignId: string; showBackstory: boolean }) {
  const c = useCharacter();
  const [checking, setChecking] = useState(false);
  const [checkError, setCheckError] = useState('');
  const [result, setResult] = useState<CheckResult | null>(null);
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState('');
  const [rewriting, setRewriting] = useState(false);
  const [rewriteError, setRewriteError] = useState('');
  // The narration workflow's voice lists: the Voice picker shows only when it has some (audio on in AI Workflows).
  const [workflows, setWorkflows] = useState<AiWorkflow[]>([]);
  const [previewing, setPreviewing] = useState(false);
  const [lastSample, setLastSample] = useState(-1);
  useEffect(() => {
    fetch(`${API}/api/config`).then(r => r.json()).then((cfg: { workflows?: AiWorkflow[] }) => setWorkflows(cfg.workflows ?? [])).catch(() => {});
  }, []);
  const voiceOptions = characterVoiceOptions(workflows, c.gender || undefined);
  const voicesOn = characterVoiceOptions(workflows, undefined).length > 0;

  function selectGender(gender: typeof c.gender) {
    c.set('gender', gender);
    // A voice from the other list doesn't follow a change of gender.
    if (c.voice && !characterVoiceOptions(workflows, gender || undefined).includes(c.voice)) c.set('voice', '');
  }

  async function preview() {
    let i = Math.floor(Math.random() * SAMPLE_LINES.length);
    if (i === lastSample) i = (i + 1) % SAMPLE_LINES.length;
    setLastSample(i);
    setPreviewing(true);
    await sampleVoice(workflows, c.voice, SAMPLE_LINES[i]!);
    setPreviewing(false);
  }

  async function checkConcept() {
    setChecking(true);
    setCheckError('');
    try {
      const r = await fetch(`${API}/api/campaigns/${campaignId}/party/backstory-check`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gamePassword: gamePasswordFor(campaignId),
          name: c.name,
          species: c.species,
          background: c.background,
          characterClass: c.characterClass,
          gender: c.gender,
          appearance: c.appearance,
          backstory: c.backstory,
        }),
      });
      const data = await r.json() as CheckResult & { error?: string };
      if (data.error) throw new Error(data.error);
      setResult(data);
    } catch (err) {
      setCheckError(err instanceof Error ? err.message : 'Concept check failed');
    } finally {
      setChecking(false);
    }
  }

  async function generateBackstory() {
    setGenerating(true);
    setGenerateError('');
    try {
      const r = await fetch(`${API}/api/campaigns/${campaignId}/party/backstory-generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gamePassword: gamePasswordFor(campaignId),
          name: c.name,
          species: c.species,
          background: c.background,
          characterClass: c.characterClass,
          gender: c.gender,
          appearance: c.appearance,
        }),
      });
      const data = await r.json() as { backstory?: string; error?: string };
      if (data.error) throw new Error(data.error);
      c.set('backstory', data.backstory ?? '');
      setResult(null);
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : 'Backstory generation failed');
    } finally {
      setGenerating(false);
    }
  }

  async function rewriteBackstory() {
    if (!result) return;
    setRewriting(true);
    setRewriteError('');
    try {
      const r = await fetch(`${API}/api/campaigns/${campaignId}/party/backstory-rewrite`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gamePassword: gamePasswordFor(campaignId),
          name: c.name,
          species: c.species,
          background: c.background,
          characterClass: c.characterClass,
          gender: c.gender,
          appearance: c.appearance,
          backstory: c.backstory,
          suggestions: result.suggestions,
        }),
      });
      const data = await r.json() as { backstory?: string; error?: string };
      if (data.error) throw new Error(data.error);
      c.set('backstory', data.backstory ?? c.backstory);
      setResult(null);
    } catch (err) {
      setRewriteError(err instanceof Error ? err.message : 'Backstory rewrite failed');
    } finally {
      setRewriting(false);
    }
  }

  const scoreClass = result == null ? '' : result.score >= 70 ? 'lore-score--good' : result.score >= 40 ? 'lore-score--mixed' : 'lore-score--poor';

  return (
    <>
      <HelpBlock title="Who They Are">
        <HelpText lines={[
          showBackstory
            ? 'Describe how your character looks and where they come from. The storyteller reads your backstory and works it into the campaign, so give them hooks: people, places and goals.'
            : 'Describe how your character looks. This is what shows on your portrait and token.',
        ]} />
      </HelpBlock>
      <div className="select-section">
        <span className="modal-label">Gender</span>
        <TileGrid
          items={CHARACTER_GENDERS.map(g => ({ id: g, name: g }))}
          selectedId={c.gender}
          onSelect={id => selectGender(id as typeof c.gender)}
        />
      </div>

      {voicesOn && (
        <div className="select-section">
          <span className="modal-label">Voice (optional)</span>
          <div className="cc-voice-row">
            <select className="modal-select" aria-label="Voice" value={c.voice} onChange={e => c.set('voice', e.target.value)}>
              <option value="">None</option>
              {voiceOptions.map(v => <option key={v} value={v}>{v}</option>)}
            </select>
            <Button variant="outline" color="secondary" size="sm" disabled={!c.voice || previewing} onClick={() => void preview()}>
              {previewing ? '▶ Playing…' : '▶ Preview'}
            </Button>
          </div>
        </div>
      )}

      <section className="spells-section">
        <div className="spells-section-header">
          <h3 className="spells-section-title">Appearance</h3>
        </div>
        <textarea
          className="modal-textarea"
          value={c.appearance}
          onChange={e => c.set('appearance', e.target.value)}
          placeholder="Optional — what does your character look like, and what are they wearing?"
          rows={5}
        />
      </section>

      {showBackstory && <>
        <section className="spells-section">
          <div className="spells-section-header">
            <h3 className="spells-section-title">Backstory</h3>
          </div>
          <textarea
            className="modal-textarea"
            value={c.backstory}
            onChange={e => c.set('backstory', e.target.value)}
            placeholder="Where did your character come from? What do they want?"
            rows={10}
          />
          <div className="finished-create-row">
            <Button variant="outline" color="secondary" onClick={generateBackstory} disabled={generating}>
              {generating ? 'Generating…' : 'Generate Backstory From World'}
            </Button>
            <Button variant="outline" color="secondary" onClick={checkConcept} disabled={checking || !c.backstory.trim()}>
              {checking ? 'Checking…' : 'Check Concept Against World Lore'}
            </Button>
          </div>
          {generateError && <p className="modal-error">{generateError}</p>}
          {checkError && <p className="modal-error">{checkError}</p>}
        </section>

        <section className="spells-section">
          <div className="spells-section-header">
            <h3 className="spells-section-title">Storyboard music (optional)</h3>
          </div>
          <StoryboardMusicField endpoint={`/api/campaigns/${campaignId}/party/${c.id}/storyboard-music`} headers={gameHeaders(campaignId)}
            value={c.storyboardMusic} onChange={music => c.set('storyboardMusic', music)} />
        </section>

        {result && (
          <section className="spells-section">
            <div className="spells-section-header">
              <h3 className="spells-section-title">Lore Fit</h3>
              <span className={`lore-score ${scoreClass}`}>{result.score}/100</span>
            </div>
            <p className="origin-feat-desc">{result.verdict}</p>
            {result.issues.length > 0 && (
              <div>
                <span className="spells-section-title">Issues</span>
                <ul className="lore-list">
                  {result.issues.map((issue, i) => <li key={i}>{issue}</li>)}
                </ul>
              </div>
            )}
            {result.suggestions.length > 0 && (
              <div>
                <span className="spells-section-title">Suggestions</span>
                <ul className="lore-list">
                  {result.suggestions.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
                <div className="finished-create-row">
                  <Button variant="outline" color="secondary" onClick={rewriteBackstory} disabled={rewriting}>
                    {rewriting ? 'Rewriting…' : 'Rewrite Using Suggestions'}
                  </Button>
                </div>
                {rewriteError && <p className="modal-error">{rewriteError}</p>}
              </div>
            )}
          </section>
        )}
      </>}
    </>
  );
}
