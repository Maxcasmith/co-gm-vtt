import { useEffect, useRef, useState } from 'react';
import type { AppConfig, NarrationModel } from 'shared';
import { previewVoice } from './narration.ts';
import ConfigureAiWorkflowsModal from './ConfigureAiWorkflowsModal.tsx';
import { Button } from './components/Button/Button.tsx';

interface Props {
  open: boolean;
  password: string;
  onClose: () => void;
  onPasswordChanged: (password: string) => void;
}

const NARRATION_MODELS: { id: NarrationModel; label: string }[] = [
  { id: 'none', label: 'None' },
  { id: 'browser', label: 'Browser Speech Synthesis (Free)' },
  { id: 'gpt-4o-mini-tts', label: 'OpenAI TTS — GPT-4o Mini (gpt-4o-mini-tts)' },
];

const OPENAI_VOICES = [
  { id: 'alloy', label: 'Alloy' },
  { id: 'ash', label: 'Ash' },
  { id: 'ballad', label: 'Ballad' },
  { id: 'cedar', label: 'Cedar' },
  { id: 'coral', label: 'Coral' },
  { id: 'echo', label: 'Echo' },
  { id: 'fable', label: 'Fable' },
  { id: 'marin', label: 'Marin' },
  { id: 'nova', label: 'Nova' },
  { id: 'onyx', label: 'Onyx' },
  { id: 'sage', label: 'Sage' },
  { id: 'shimmer', label: 'Shimmer' },
  { id: 'verse', label: 'Verse' },
];

const DEFAULT_CONFIG: AppConfig = {
  workflows: [],
  apiKeys: { openai: '', anthropic: '', deepseek: '', kimi: '', qwen: '' },
  image: { generateWorldMap: false, generateTilesets: false, generateStoryboard: false, generateBestiaryPortraits: false, generatePropImages: false },
  narration: { model: 'none', voice: 'onyx' },
  adminPassword: '',
  dmBatchWindowSeconds: 2,
};

const API = `http://${window.location.hostname}:3001`;

export default function SettingsSidebar({ open, password, onClose, onPasswordChanged }: Props) {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [saved, setSaved] = useState<AppConfig>(DEFAULT_CONFIG);
  const [imageStatus, setImageStatus] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [narrationPreviewing, setNarrationPreviewing] = useState(false);
  const [workflowsModalOpen, setWorkflowsModalOpen] = useState(false);
  const [applyError, setApplyError] = useState('');
  const discardRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    if (!open) return;
    setApplyError('');
    fetch(`${API}/api/config`)
      .then(r => r.json())
      .then((c: AppConfig) => { setConfig(c); setSaved(c); })
      .catch(() => { });
  }, [open]);

  const isDirty = JSON.stringify(config) !== JSON.stringify(saved);

  function handleCancel() {
    if (isDirty) { discardRef.current?.showModal(); return; }
    onClose();
  }

  function handleDiscard() {
    discardRef.current?.close();
    setConfig(saved);
    onClose();
  }

  async function handleApply() {
    const r = await fetch(`${API}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-password': password },
      body: JSON.stringify(config),
    });
    if (!r.ok) {
      setApplyError(r.status === 401 ? 'Incorrect admin password — changes were not saved.' : 'Failed to save settings.');
      return;
    }
    setApplyError('');
    if (config.adminPassword.trim()) onPasswordChanged(config.adminPassword);
    setSaved(config);
    onClose();
  }

  async function testImageConnection() {
    setImageStatus('testing');
    try {
      const r = await fetch(`${API}/api/config/test`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'image' }),
      });
      const { ok } = await r.json() as { ok: boolean };
      setImageStatus(ok ? 'ok' : 'fail');
    } catch {
      setImageStatus('fail');
    }
  }

  const isOpenAIVoice = config.narration.model === 'gpt-4o-mini-tts';

  async function handleNarrationPreview() {
    if (!isOpenAIVoice || narrationPreviewing) return;
    setNarrationPreviewing(true);
    await previewVoice(config.narration.voice);
    setNarrationPreviewing(false);
  }

  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={handleCancel} />}
      <aside className={`settings-sidebar ${open ? 'settings-sidebar--open' : ''}`}>
        <div className="settings-sidebar-header">
          <h2 className="settings-title">Settings</h2>
        </div>

        <div className="settings-body">
          <section className="settings-section">
            <h3 className="settings-section-title">API Keys</h3>
            <label className="modal-label">
              ChatGPT (OpenAI)
              <input
                className="modal-input"
                type="password"
                value={config.apiKeys.openai}
                onChange={e => setConfig(c => ({ ...c, apiKeys: { ...c.apiKeys, openai: e.target.value } }))}
                placeholder="sk-..."
              />
            </label>
            <label className="modal-label">
              Anthropic
              <input
                className="modal-input"
                type="password"
                value={config.apiKeys.anthropic}
                onChange={e => setConfig(c => ({ ...c, apiKeys: { ...c.apiKeys, anthropic: e.target.value } }))}
                placeholder="sk-ant-..."
              />
            </label>
            <label className="modal-label">
              DeepSeek
              <input
                className="modal-input"
                type="password"
                value={config.apiKeys.deepseek}
                onChange={e => setConfig(c => ({ ...c, apiKeys: { ...c.apiKeys, deepseek: e.target.value } }))}
                placeholder="sk-..."
              />
            </label>
            <label className="modal-label">
              Kimi (Moonshot AI)
              <input
                className="modal-input"
                type="password"
                value={config.apiKeys.kimi}
                onChange={e => setConfig(c => ({ ...c, apiKeys: { ...c.apiKeys, kimi: e.target.value } }))}
                placeholder="sk-..."
              />
            </label>
            <label className="modal-label">
              Qwen (Alibaba)
              <input
                className="modal-input"
                type="password"
                value={config.apiKeys.qwen}
                onChange={e => setConfig(c => ({ ...c, apiKeys: { ...c.apiKeys, qwen: e.target.value } }))}
                placeholder="sk-..."
              />
            </label>
          </section>

          <div className="settings-divider" />

          <section className="settings-section">
            <h3 className="settings-section-title">Admin Password</h3>
            <label className="modal-label">
              New Password
              <input
                className="modal-input"
                type="password"
                value={config.adminPassword}
                onChange={e => setConfig(c => ({ ...c, adminPassword: e.target.value }))}
                placeholder="Leave blank to keep the current password"
                autoComplete="new-password"
              />
            </label>
          </section>

          <div className="settings-divider" />

          <section className="settings-section">
            <h3 className="settings-section-title">AI Workflows</h3>
            <p className="settings-section-note">Configure named workflows, each with its own model chain, and assign which AI features each one handles.</p>
            <Button variant="outline" color="secondary" onClick={() => setWorkflowsModalOpen(true)}>Configure AI Workflows</Button>
          </section>

          <div className="settings-divider" />

          <section className="settings-section">
            <h3 className="settings-section-title">Virtual DM</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Response Batch Window</span>
                <span className="settings-toggle-desc">
                  How long (seconds) the DM waits for other players in the same group before replying, so messages sent close together get one combined response. 0 replies immediately.
                </span>
              </div>
              <input
                className="modal-input settings-number-input"
                type="number"
                min={0}
                max={10}
                step={0.5}
                value={config.dmBatchWindowSeconds}
                onChange={e => setConfig(c => ({ ...c, dmBatchWindowSeconds: Math.max(0, Number(e.target.value) || 0) }))}
              />
            </div>
          </section>

          <div className="settings-divider" />

          <section className="settings-section">
            <h3 className="settings-section-title">Image Generation</h3>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Generate world map for campaigns</span>
                <span className="settings-toggle-desc">
                  {config.image.generateWorldMap
                    ? 'A world map will be generated after campaign creation and used as the canvas background outside of combat.'
                    : 'No world map will be generated. The canvas will be blank outside of combat.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${config.image.generateWorldMap ? 'settings-toggle--on' : ''}`}
                onClick={() => setConfig(c => ({ ...c, image: { ...c.image, generateWorldMap: !c.image.generateWorldMap } }))}
                aria-pressed={config.image.generateWorldMap}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Generate custom tilesets for dungeon themes</span>
                <span className="settings-toggle-desc">
                  {config.image.generateTilesets
                    ? 'When a dungeon’s theme has no matching tileset, one is generated with AI before the dungeon loads.'
                    : 'Dungeons with no matching tileset fall back to the default look instead of generating one.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${config.image.generateTilesets ? 'settings-toggle--on' : ''}`}
                onClick={() => setConfig(c => ({ ...c, image: { ...c.image, generateTilesets: !c.image.generateTilesets } }))}
                aria-pressed={config.image.generateTilesets}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Generate storyboards</span>
                <span className="settings-toggle-desc">
                  {config.image.generateStoryboard
                    ? 'When a character is finished, their backstory is turned into a 9-slide opening storyboard (dungeon-crawl campaigns also get one for the scenario itself), played as a slideshow the first time anyone starts the session.'
                    : 'No opening storyboards will be generated for new characters or scenarios.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${config.image.generateStoryboard ? 'settings-toggle--on' : ''}`}
                onClick={() => setConfig(c => ({ ...c, image: { ...c.image, generateStoryboard: !c.image.generateStoryboard } }))}
                aria-pressed={config.image.generateStoryboard}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Generate bestiary portraits</span>
                <span className="settings-toggle-desc">
                  {config.image.generateBestiaryPortraits
                    ? 'When a dungeon introduces a creature with no portrait yet, one is generated with AI and reused for every future encounter.'
                    : 'Creatures show no generated portrait until one already exists in storage.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${config.image.generateBestiaryPortraits ? 'settings-toggle--on' : ''}`}
                onClick={() => setConfig(c => ({ ...c, image: { ...c.image, generateBestiaryPortraits: !c.image.generateBestiaryPortraits } }))}
                aria-pressed={config.image.generateBestiaryPortraits}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-toggle-row">
              <div className="settings-toggle-text">
                <span className="settings-toggle-label">Generate prop images for dungeon crawls</span>
                <span className="settings-toggle-desc">
                  {config.image.generatePropImages
                    ? 'When a dungeon introduces a decorative prop with no sprite yet, one is generated with AI and reused for every future dungeon.'
                    : 'Props show no generated sprite until one already exists in storage.'}
                </span>
              </div>
              <Button
                variant="ghost"
                className={`settings-toggle ${config.image.generatePropImages ? 'settings-toggle--on' : ''}`}
                onClick={() => setConfig(c => ({ ...c, image: { ...c.image, generatePropImages: !c.image.generatePropImages } }))}
                aria-pressed={config.image.generatePropImages}
              >
                <span className="settings-toggle-thumb" />
              </Button>
            </div>
            <div className="settings-test-row">
              <Button variant="ghost" className="btn-test" onClick={() => void testImageConnection()} disabled={imageStatus === 'testing'}>
                {imageStatus === 'testing' ? 'Testing…' : 'Test Connection'}
              </Button>
              {imageStatus !== 'idle' && imageStatus !== 'testing' && (
                <span className={`status-badge status-badge--${imageStatus}`}>
                  {imageStatus === 'ok' ? '● Connected' : '● Failed'}
                </span>
              )}
            </div>
          </section>

          <div className="settings-divider" />

          <section className="settings-section">
            <h3 className="settings-section-title">Narration</h3>
            <label className="modal-label">
              Voice Provider
              <select
                className="modal-select"
                value={config.narration.model}
                onChange={e => setConfig(c => ({ ...c, narration: { ...c.narration, model: e.target.value as NarrationModel } }))}
              >
                {NARRATION_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </label>
            {isOpenAIVoice && (
              <>
                <label className="modal-label">
                  Voice
                  <div className="settings-voice-row">
                    <select
                      className="modal-select"
                      value={config.narration.voice}
                      onChange={e => setConfig(c => ({ ...c, narration: { ...c.narration, voice: e.target.value } }))}
                    >
                      {OPENAI_VOICES.map(v => <option key={v.id} value={v.id}>{v.label}</option>)}
                    </select>
                    <Button
                      variant="ghost"
                      className="btn-test"
                      onClick={() => void handleNarrationPreview()}
                      disabled={narrationPreviewing || !config.apiKeys.openai}
                    >
                      {narrationPreviewing ? '▶ Playing…' : '▶ Preview'}
                    </Button>
                  </div>
                </label>
              </>
            )}
          </section>
        </div>

        <div className={`settings-footer${applyError ? ' modal-actions--split' : ''}`}>
          {applyError && <p className="admin-error">{applyError}</p>}
          <div className="modal-action-btns">
            <Button variant="outline" color="secondary" onClick={handleCancel}>Cancel</Button>
            <Button onClick={() => void handleApply()}>Apply</Button>
          </div>
        </div>
      </aside>

      <dialog ref={discardRef} className="modal">
        <h2 className="modal-title">Discard changes?</h2>
        <p className="modal-body-text">You have unsaved changes. Discard them?</p>
        <div className="modal-actions">
          <Button variant="outline" color="secondary" onClick={() => discardRef.current?.close()}>Keep editing</Button>
          <Button onClick={handleDiscard}>Discard</Button>
        </div>
      </dialog>

      <ConfigureAiWorkflowsModal
        open={workflowsModalOpen}
        workflows={config.workflows}
        onCancel={() => setWorkflowsModalOpen(false)}
        onSave={newWorkflows => {
          setConfig(c => ({ ...c, workflows: newWorkflows }));
          setWorkflowsModalOpen(false);
        }}
      />

    </>
  );
}
