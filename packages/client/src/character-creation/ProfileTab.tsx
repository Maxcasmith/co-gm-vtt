import { useState, useCallback } from 'react';
import { gamePasswordFor } from '../login.ts';
import { Button } from '../components/Button/Button.tsx';
import { useCharacter, type ConceptSuggestions } from './CharacterContext.tsx';
import ImageCropModal from './ImageCropModal.tsx';
import InfoTooltip from '../create-campaign/InfoTooltip.tsx';
import type { AttributeGenerationMethods } from 'shared';
import { useAppMeta } from '../AppMetaContext.tsx';
import { autoBuild } from './autoBuild.ts';

const API = `http://${window.location.hostname}:3001`;

/** `simple` (Admin Test Battle): just portrait and name — no join password, no AI build suggestions. */
export default function ProfileTab({ campaignId, attributeMethods, simple = false }: { campaignId: string; attributeMethods: AttributeGenerationMethods; simple?: boolean }) {
  const c = useCharacter();
  const { enabledSources } = useAppMeta();
  const [chosen, setChosen] = useState<number | null>(null);
  const [buildStep, setBuildStep] = useState('');
  const [buildError, setBuildError] = useState('');
  const [built, setBuilt] = useState(false);
  const [suggestedFor, setSuggestedFor] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const [cropFile, setCropFile] = useState<File | null>(null);
  const [tokenVersion, setTokenVersion] = useState(0);
  const [suggesting, setSuggesting] = useState(false);
  const [suggestError, setSuggestError] = useState('');

  async function suggestConcept() {
    setSuggesting(true);
    setSuggestError('');
    try {
      const r = await fetch(`${API}/api/campaigns/${campaignId}/party/concept-suggest`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gamePassword: gamePasswordFor(campaignId), concept: c.aiConcept }),
      });
      const data = await r.json() as ConceptSuggestions & { error?: string };
      if (data.error) throw new Error(data.error);
      c.set('aiConceptSuggestions', data);
      setChosen(null);
      setBuilt(false);
      setSuggestedFor(c.aiConcept);
    } catch (err) {
      setSuggestError(err instanceof Error ? err.message : 'Concept suggestion failed');
    } finally {
      setSuggesting(false);
    }
  }

  async function buildChosen() {
    const opt = chosen === null ? undefined : c.aiConceptSuggestions?.options[chosen];
    if (!opt) return;
    setBuildError('');
    setBuilt(false);
    try {
      await autoBuild(c, opt, { campaignId, enabledSources, attributeMethods, onStep: setBuildStep });
      setBuilt(true);
    } catch (err) {
      setBuildError(err instanceof Error ? err.message : 'Auto-build failed');
    } finally {
      setBuildStep('');
    }
  }

  const uploadCroppedImage = useCallback(async (base64image: string) => {
    setCropFile(null);
    setUploading(true);
    setUploadError('');
    c.set('portraitBase64', base64image);
    try {
      const r = await fetch(`${API}/api/campaigns/${campaignId}/party/portrait`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ gamePassword: gamePasswordFor(campaignId), charId: c.id, base64image }),
      });
      const data = await r.json() as { portraitPath?: string; tokenPath?: string; error?: string };
      if (data.error) throw new Error(data.error);
      c.set('portraitPath', data.portraitPath ?? '');
      c.set('tokenPath', data.tokenPath ?? '');
      setTokenVersion(v => v + 1);
    } catch (err) {
      setUploadError(err instanceof Error ? err.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  }, [campaignId, c]);

  return (
    <>
      {/* ── portrait + name (top) ── */}
      <div className="portrait-name-row">
        <label
          className={`inline-portrait-drop inline-portrait-drop--compact ${uploading ? 'inline-portrait-drop--loading' : ''}`}
          onDragOver={e => e.preventDefault()}
          onDrop={e => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f && !uploading) setCropFile(f); }}
        >
          {c.portraitBase64
            ? <img src={`data:image/jpeg;base64,${c.portraitBase64}`} className="inline-portrait-preview" alt="Portrait" />
            : <span className="portrait-upload-hint">{uploading ? 'Processing…' : '+ Photo'}</span>
          }
          <input
            type="file"
            accept="image/*"
            className="portrait-file-input"
            disabled={uploading}
            onChange={e => { const f = e.target.files?.[0]; if (f) setCropFile(f); e.target.value = ''; }}
          />
        </label>

        <div className="inline-token-box">
          {c.tokenPath
            ? <img src={`${API}/api/campaigns/${campaignId}/party/${c.id}/token?v=${tokenVersion}`} className="inline-token-img" alt="Token" />
            : <span className="portrait-upload-hint">Token</span>
          }
        </div>
      </div>

      <div className="portrait-name-fields">
        {uploadError && <p className="modal-error">{uploadError}</p>}
        <label className="modal-label">
          <span className="create-label-row">
            Character Name
            <InfoTooltip text="What your character is called in the campaign." />
          </span>
          <input className="modal-input" value={c.name} onChange={e => c.set('name', e.target.value)} placeholder="Enter character name…" />
        </label>
        {!simple && (
          <label className="modal-label">
            <span className="create-label-row">
              Join Password
              <InfoTooltip text="Required to join the game as this character. Save it, you can't recover it later." />
            </span>
            <input className="modal-input" type="password" value={c.password} onChange={e => c.set('password', e.target.value)} placeholder="Choose a password to join as this character" />
          </label>
        )}
      </div>

      {!simple && (
        <section className="spells-section">
          <div className="spells-section-header">
            <h3 className="spells-section-title">Not Sure Where to Start?</h3>
          </div>
          <p className="origin-feat-desc">Tell us all about your character, we'll help you build them.</p>
          <textarea
            className="modal-textarea"
            value={c.aiConcept}
            onChange={e => c.set('aiConcept', e.target.value)}
            placeholder="e.g. A grizzled ex-soldier who lost their squad and now just wants to protect people who can't protect themselves…"
            rows={5}
          />
          <div className="finished-create-row">
            <Button variant="outline" color="secondary" onClick={suggestConcept} disabled={suggesting || !c.aiConcept.trim() || c.aiConcept === suggestedFor}>
              {suggesting ? 'Thinking…' : 'Suggest a Build'}
            </Button>
          </div>
          {suggestError && <p className="modal-error">{suggestError}</p>}

          {c.aiConceptSuggestions && (
            <div className="concept-suggestions">
              <p className="origin-feat-desc">{c.aiConceptSuggestions.summary}</p>
              {c.aiConceptSuggestions.options.map((opt, i) => (
                <Button
                  key={i}
                  variant="ghost"
                  className={`concept-option ${chosen === i ? 'concept-option--chosen' : ''}`}
                  aria-pressed={chosen === i}
                  disabled={!!buildStep}
                  onClick={() => { if (i !== chosen) { setChosen(i); setBuilt(false); } }}
                >
                  <span className="concept-option-title">{opt.class} — {opt.subspecies ? `${opt.species} (${opt.subspecies})` : opt.species}</span>
                  <span className="concept-option-reason">{opt.reason}</span>
                  {opt.skills.length > 0 && (
                    <span className="concept-option-line"><strong>Skills:</strong> {opt.skills.join(', ')}</span>
                  )}
                  {opt.spells.length > 0 && (
                    <span className="concept-option-line"><strong>Spells:</strong> {opt.spells.join(', ')}</span>
                  )}
                </Button>
              ))}
              <div className="finished-create-row">
                <Button onClick={() => void buildChosen()} disabled={chosen === null || !!buildStep || built}>
                  {buildStep || 'Build This Character'}
                </Button>
              </div>
              {built && <p className="autobuild-done">Done — every step is filled in. Add a portrait, name and password here, then check Info before you finish.</p>}
              {buildError && <p className="modal-error">{buildError}</p>}
            </div>
          )}
        </section>
      )}

      <ImageCropModal
        file={cropFile}
        onCancel={() => setCropFile(null)}
        onConfirm={base64 => void uploadCroppedImage(base64)}
      />
    </>
  );
}
