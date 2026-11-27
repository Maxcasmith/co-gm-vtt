import { useEffect, useState } from 'react';
import type { AppConfig } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { useAppMeta } from './AppMetaContext.tsx';
import { adminTokenHeader } from './adminAuth.ts';

interface Props {
  open: boolean;
  adminToken: string;
  /** Last saved config — keys save on top of it, so unsaved workflow edits never ride along. */
  config: AppConfig;
  onClose: () => void;
  onSaved: (config: AppConfig) => void;
}

const API = `http://${window.location.hostname}:3001`;

const KEY_FIELDS: { key: keyof AppConfig['apiKeys']; label: string; placeholder: string }[] = [
  { key: 'openai', label: 'ChatGPT (OpenAI)', placeholder: 'sk-...' },
  { key: 'anthropic', label: 'Anthropic', placeholder: 'sk-ant-...' },
  { key: 'deepseek', label: 'DeepSeek', placeholder: 'sk-...' },
  { key: 'kimi', label: 'Kimi (Moonshot AI)', placeholder: 'sk-...' },
  { key: 'qwen', label: 'Qwen (Alibaba)', placeholder: 'sk-...' },
];

export default function ApiKeysSidebar({ open, adminToken, config, onClose, onSaved }: Props) {
  const [keys, setKeys] = useState(config.apiKeys);
  const [error, setError] = useState('');
  // SaaS keys come from server env (packages/api/env-example); only desktop edits them here.
  const keysFromEnv = useAppMeta().platform === 'web';

  useEffect(() => {
    if (!open) return;
    setKeys(config.apiKeys);
    setError('');
  }, [open, config]);

  async function handleSave() {
    const next = { ...config, apiKeys: keys };
    try {
      const r = await fetch(`${API}/api/config`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', ...adminTokenHeader(adminToken) },
        body: JSON.stringify(next),
      });
      if (!r.ok) {
        setError(r.status === 401 ? 'Admin login expired, log in again — keys were not saved.' : 'Failed to save API keys.');
        return;
      }
      onSaved(next);
    } catch {
      setError('Failed to save API keys.');
    }
  }

  return (
    <>
      {open && <div className="sidebar-backdrop" onClick={onClose} />}
      <aside className={`settings-sidebar ${open ? 'settings-sidebar--open' : ''}`}>
        <div className="settings-sidebar-header">
          <h2 className="settings-title">API Keys</h2>
        </div>

        <div className="settings-body">
          <section className="settings-section">
            {keysFromEnv ? (
              <p className="settings-section-note">Provider keys are managed in the server environment and never sent to the browser.</p>
            ) : KEY_FIELDS.map(f => (
              <label key={f.key} className="modal-label">
                {f.label}
                <input
                  className="modal-input"
                  type="password"
                  value={keys[f.key]}
                  onChange={e => setKeys(k => ({ ...k, [f.key]: e.target.value }))}
                  placeholder={f.placeholder}
                />
              </label>
            ))}
          </section>
        </div>

        <div className={`settings-footer${error ? ' modal-actions--split' : ''}`}>
          {error && <p className="admin-error">{error}</p>}
          <div className="modal-action-btns">
            <Button variant="outline" color="secondary" onClick={onClose}>Cancel</Button>
            {!keysFromEnv && <Button onClick={() => void handleSave()}>Save</Button>}
          </div>
        </div>
      </aside>
    </>
  );
}
