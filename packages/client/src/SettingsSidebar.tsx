import { useEffect, useRef, useState } from 'react';
import type { AppConfig } from 'shared';
import ConfigureAiWorkflowsModal from './ConfigureAiWorkflowsModal.tsx';
import { Button } from './components/Button/Button.tsx';
import { useAppMeta } from './AppMetaContext.tsx';

interface Props {
  open: boolean;
  password: string;
  onClose: () => void;
  onPasswordChanged: (password: string) => void;
  onOpenCustomProviders: () => void;
}

const DEFAULT_CONFIG: AppConfig = {
  workflows: [],
  customProviders: [],
  apiKeys: { openai: '', anthropic: '', deepseek: '', kimi: '', qwen: '' },
  image: { generateTilesets: false, generateStoryboard: false, generateBestiaryPortraits: false, generatePropImages: false },
  adminPassword: '',
  dmBatchWindowSeconds: 2,
  devSkipSessionProcessing: false,
};

const API = `http://${window.location.hostname}:3001`;

export default function SettingsSidebar({ open, password, onClose, onPasswordChanged, onOpenCustomProviders }: Props) {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [saved, setSaved] = useState<AppConfig>(DEFAULT_CONFIG);
  const [imageStatus, setImageStatus] = useState<'idle' | 'testing' | 'ok' | 'fail'>('idle');
  const [workflowsModalOpen, setWorkflowsModalOpen] = useState(false);
  const [applyError, setApplyError] = useState('');
  const discardRef = useRef<HTMLDialogElement>(null);
  // SaaS keys come from server env (packages/api/env-example); only desktop edits them here.
  const { platform, srdOnly } = useAppMeta();
  const keysFromEnv = platform === 'web';
  // srdOnly is false exactly when the API runs with NODE_ENV=development.
  const isDevApi = !srdOnly;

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

  function openCustomProviders() {
    if (isDirty && !window.confirm('Discard unsaved settings?')) return;
    setConfig(saved);
    onOpenCustomProviders();
  }

  async function handleApply() {
    const r = await fetch(`${API}/api/config`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'x-admin-password': password },
      body: JSON.stringify(config),
    });
    if (!r.ok) {
      const reason = r.status === 400 ? ((await r.json().catch(() => ({}))) as { error?: string }).error : undefined;
      setApplyError(r.status === 401 ? 'Incorrect admin password — changes were not saved.' : reason ? `Not saved: ${reason}` : 'Failed to save settings.');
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
            {keysFromEnv ? (
              <p className="settings-section-note">Provider keys are managed in the server environment and never sent to the browser.</p>
            ) : (<>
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
            </>)}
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
            {/* Local LAN servers only — the SaaS build never offers them. */}
            {!keysFromEnv && (<>
              <p className="settings-section-note">Add your own OpenAI-compatible LLM or TTS server, then pick it in a workflow.</p>
              <Button variant="outline" color="secondary" onClick={openCustomProviders}>Custom Providers</Button>
            </>)}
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

          {isDevApi && (<>
            <div className="settings-divider" />

            <section className="settings-section">
              <h3 className="settings-section-title">Development</h3>
              <div className="settings-toggle-row">
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">Skip session-end processing</span>
                  <span className="settings-toggle-desc">
                    {config.devSkipSessionProcessing
                      ? 'Ending a session only archives the chat log — no entity notes, relationships, session notes, act checks or goal review.'
                      : 'Ending a session runs the full notes pass (entity notes, relationships, session notes, act checks, goal review).'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  className={`settings-toggle ${config.devSkipSessionProcessing ? 'settings-toggle--on' : ''}`}
                  onClick={() => setConfig(c => ({ ...c, devSkipSessionProcessing: !c.devSkipSessionProcessing }))}
                  aria-pressed={config.devSkipSessionProcessing}
                >
                  <span className="settings-toggle-thumb" />
                </Button>
              </div>
            </section>
          </>)}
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
        customProviders={config.customProviders}
        hasOpenAIKey={!!saved.apiKeys.openai}
        adminPassword={password}
        onCancel={() => setWorkflowsModalOpen(false)}
        onSave={newWorkflows => {
          setConfig(c => ({ ...c, workflows: newWorkflows }));
          setWorkflowsModalOpen(false);
        }}
      />

    </>
  );
}
