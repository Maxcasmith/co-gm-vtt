import { useEffect, useRef, useState } from 'react';
import type { AppConfig } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { useAppMeta } from './AppMetaContext.tsx';

interface Props {
  open: boolean;
  password: string;
  onClose: () => void;
  onPasswordChanged: (password: string) => void;
}

const DEFAULT_CONFIG: AppConfig = {
  workflows: [],
  customProviders: [],
  apiKeys: { openai: '', anthropic: '', deepseek: '', kimi: '', qwen: '' },
  adminPassword: '',
  dmBatchWindowSeconds: 2,
  enabledSources: ['homebrew'],
  devSkipSessionProcessing: false,
  devTestWorlds: false,
  devSkipBackstoryIntegration: false,
  devSkipArt: false,
};

const API = `http://${window.location.hostname}:3001`;

export default function SettingsSidebar({ open, password, onClose, onPasswordChanged }: Props) {
  const [config, setConfig] = useState<AppConfig>(DEFAULT_CONFIG);
  const [saved, setSaved] = useState<AppConfig>(DEFAULT_CONFIG);
  const [applyError, setApplyError] = useState('');
  const discardRef = useRef<HTMLDialogElement>(null);
  const { isDev: isDevApi } = useAppMeta();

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
      const reason = r.status === 400 ? ((await r.json().catch(() => ({}))) as { error?: string }).error : undefined;
      setApplyError(r.status === 401 ? 'Incorrect admin password — changes were not saved.' : reason ? `Not saved: ${reason}` : 'Failed to save settings.');
      return;
    }
    setApplyError('');
    if (config.adminPassword.trim()) onPasswordChanged(config.adminPassword);
    setSaved(config);
    onClose();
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
              <div className="settings-toggle-row">
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">Small test worlds</span>
                  <span className="settings-toggle-desc">
                    {config.devTestWorlds
                      ? 'New campaigns get 2 regions (a city and a town each, 3 places apiece, one hidden site) and dungeon crawls 3–4 rooms — cheap test data.'
                      : 'New campaigns and dungeon crawls are generated at full size.'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  className={`settings-toggle ${config.devTestWorlds ? 'settings-toggle--on' : ''}`}
                  onClick={() => setConfig(c => ({ ...c, devTestWorlds: !c.devTestWorlds }))}
                  aria-pressed={config.devTestWorlds}
                >
                  <span className="settings-toggle-thumb" />
                </Button>
              </div>
              <div className="settings-toggle-row">
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">Skip backstory integration</span>
                  <span className="settings-toggle-desc">
                    {config.devSkipBackstoryIntegration
                      ? 'Finishing a character does not weave their backstory into the world — no NPCs, locations or quest hooks are generated from it.'
                      : 'Finishing a character turns their backstory into world NPCs, locations and quest hooks.'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  className={`settings-toggle ${config.devSkipBackstoryIntegration ? 'settings-toggle--on' : ''}`}
                  onClick={() => setConfig(c => ({ ...c, devSkipBackstoryIntegration: !c.devSkipBackstoryIntegration }))}
                  aria-pressed={config.devSkipBackstoryIntegration}
                >
                  <span className="settings-toggle-thumb" />
                </Button>
              </div>
              <div className="settings-toggle-row">
                <div className="settings-toggle-text">
                  <span className="settings-toggle-label">Skip art generation</span>
                  <span className="settings-toggle-desc">
                    {config.devSkipArt
                      ? 'No images are generated, whatever AI Workflows ticks — tilesets, portraits, props, storyboards and covers only reuse art already stored.'
                      : 'Images are generated for whatever the image workflows in AI Workflows tick.'}
                  </span>
                </div>
                <Button
                  variant="ghost"
                  className={`settings-toggle ${config.devSkipArt ? 'settings-toggle--on' : ''}`}
                  onClick={() => setConfig(c => ({ ...c, devSkipArt: !c.devSkipArt }))}
                  aria-pressed={config.devSkipArt}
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
    </>
  );
}
