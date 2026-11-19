import { useEffect, useState } from 'react';
import type { AiWorkflow, AppConfig, CustomParam, CustomProvider, WorkflowType } from 'shared';
import AdminPageShell from './AdminPageShell.tsx';
import { Button } from './components/Button/Button.tsx';
import { genId } from './genId.ts';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

const API = `http://${window.location.hostname}:3001`;

interface Props {
  password: string;
  /** Back to AI Workflows, where the new providers show up. */
  onBack: () => void;
}

const TEXT_FIELDS: { key: 'baseUrl' | 'apiKey'; label: string; placeholder: string; secret?: boolean }[] = [
  { key: 'baseUrl', label: 'Base URL', placeholder: 'http://localhost:1234/v1' },
  { key: 'apiKey', label: 'API key (optional)', placeholder: 'Sent as Authorization: Bearer …', secret: true },
];

const AUDIO_FIELDS: { key: 'host' | 'endpoint' | 'textAttribute' | 'voiceAttribute'; label: string; placeholder: string }[] = [
  { key: 'host', label: 'Host', placeholder: 'http://localhost:8880' },
  { key: 'endpoint', label: 'Endpoint', placeholder: '/v1/tts' },
  { key: 'textAttribute', label: 'Text attribute', placeholder: 'text' },
  { key: 'voiceAttribute', label: 'Voice attribute', placeholder: 'voice' },
];

function newProvider(type: WorkflowType): CustomProvider {
  const id = genId();
  return type === 'text'
    ? { id, name: 'New Text Provider', type, baseUrl: '', apiKey: '', models: [''], params: [] }
    : { id, name: 'New Audio Provider', type, host: '', endpoint: '', textAttribute: 'text', voiceAttribute: 'voice', voices: [''], params: [] };
}

/** Names of the saved workflows using provider `id` — the server refuses to delete it while any do. */
function usersOf(id: string, workflows: AiWorkflow[]): string[] {
  return workflows.filter(w => w.type === 'text'
    ? w.models.some(m => m.provider === 'customProvider' && m.providerId === id)
    : w.voices.some(v => v.provider === 'customProvider' && v.providerId === id)).map(w => w.name);
}

function StringList({ label, placeholder, values, onChange }: { label: string; placeholder: string; values: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="modal-label">
      {label}
      {values.map((v, i) => (
        <div className="custom-provider-row" key={i}>
          <input className="modal-input" aria-label={`${label} ${i + 1}`} placeholder={placeholder} value={v} onChange={e => onChange(values.map((x, j) => j === i ? e.target.value : x))} />
          <Button variant="ghost" aria-label={`Remove ${v || 'row'}`} onClick={() => onChange(values.filter((_, j) => j !== i))}>×</Button>
        </div>
      ))}
      <Button variant="outline" color="secondary" onClick={() => onChange([...values, ''])}>+ Add</Button>
    </div>
  );
}

function ParamList({ params, onChange }: { params: CustomParam[]; onChange: (p: CustomParam[]) => void }) {
  const set = (i: number, patch: Partial<CustomParam>) => onChange(params.map((p, j) => j === i ? { ...p, ...patch } : p));
  return (
    <div className="modal-label">
      Extra body params
      <span className="modal-hint">Numbers, true/false and JSON are sent as-is; anything else as text.</span>
      {params.map((p, i) => (
        <div className="custom-provider-row" key={i}>
          <input className="modal-input" aria-label={`Param ${i + 1} key`} placeholder="Key (temperature)" value={p.key} onChange={e => set(i, { key: e.target.value })} />
          <input className="modal-input" aria-label={`Param ${i + 1} value`} placeholder="Value (0.7)" value={p.value} onChange={e => set(i, { value: e.target.value })} />
          <Button variant="ghost" aria-label={`Remove ${p.key || 'param'}`} onClick={() => onChange(params.filter((_, j) => j !== i))}>×</Button>
        </div>
      ))}
      <Button variant="outline" color="secondary" onClick={() => onChange([...params, { key: '', value: '' }])}>+ Add Param</Button>
    </div>
  );
}

export default function CustomProvidersPage({ password, onBack }: Props) {
  const [saved, setSaved] = useState<CustomProvider[]>([]);
  const [draft, setDraft] = useState<CustomProvider[]>([]);
  const [workflows, setWorkflows] = useState<AiWorkflow[]>([]);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    fetch(`${API}/api/config/custom-providers`, { headers: { 'x-admin-password': password } })
      .then(r => r.ok ? r.json() as Promise<CustomProvider[]> : Promise.reject(new Error(r.status === 404 ? 'Custom providers are desktop-only.' : 'Failed to load custom providers.')))
      .then(list => { setSaved(list); setDraft(list); })
      .catch((err: Error) => setError(err.message));
    fetch(`${API}/api/config`)
      .then(r => r.json() as Promise<AppConfig>)
      .then(c => setWorkflows(c.workflows))
      .catch(() => { });
  }, [password]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);

  function replace(next: CustomProvider) {
    setDraft(d => d.map(p => p.id === next.id ? next : p));
  }

  function toggle(id: string) {
    setExpanded(prev => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  function add(type: WorkflowType) {
    const p = newProvider(type);
    setDraft(d => [...d, p]);
    setExpanded(prev => new Set(prev).add(p.id));
  }

  async function save() {
    setSaving(true);
    setError('');
    try {
      const r = await fetch(`${API}/api/config/custom-providers`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', 'x-admin-password': password },
        body: JSON.stringify(draft),
      });
      if (!r.ok) {
        const reason = ((await r.json().catch(() => ({}))) as { error?: string }).error;
        setError(reason ? `Not saved: ${reason}` : 'Failed to save custom providers.');
        return;
      }
      setSaved(draft);
    } catch {
      setError('Failed to save custom providers.');
    } finally {
      setSaving(false);
    }
  }

  function handleBack() {
    if (dirty && !window.confirm('Discard unsaved custom provider changes?')) return;
    onBack();
  }

  const actions = (
    <>
      <Button variant="outline" color="secondary" onClick={() => add('text')}>New Text Provider</Button>
      <Button variant="outline" color="secondary" onClick={() => add('audio')}>New Audio Provider</Button>
      <Button onClick={() => void save()} disabled={!dirty || saving}>{saving ? 'Saving…' : 'Save'}</Button>
    </>
  );

  return (
    <AdminPageShell title="Custom Providers" onHome={handleBack} homeLabel="← Back to Workflows" actions={actions}>
      <p className="modal-hint plot-hook-intro">
        Your own LLM and TTS servers, saved on this machine only. Once saved, pick them from AI Workflows.
      </p>
      {error && <p className="admin-error">{error}</p>}

      {draft.length === 0 ? (
        <div className="admin-table-card"><p className="admin-empty">No custom providers yet.</p></div>
      ) : (
        <div className="tiles-accordion">
          {draft.map(p => {
            const isOpen = expanded.has(p.id);
            const users = usersOf(p.id, workflows);
            const options = p.type === 'text' ? p.models : p.voices;
            return (
              <div key={p.id} className="tiles-accordion-item">
                <div className="tiles-accordion-header">
                  <Button variant="ghost" className="tiles-accordion-toggle" onClick={() => toggle(p.id)} aria-expanded={isOpen}>
                    <span className="tiles-accordion-caret">{isOpen ? '▾' : '▸'}</span>
                    <span className="tiles-accordion-name">{p.name || 'Unnamed'}</span>
                    <span className="admin-module-counts">
                      {p.type === 'text' ? 'Text' : 'Audio'} · {options.length} {p.type === 'text' ? 'model' : 'voice'}{options.length === 1 ? '' : 's'}
                    </span>
                  </Button>
                  <Tooltip as={Button} text={users.length ? `Used by ${users.join(', ')} — remove it there first` : undefined}
                    variant="outline"
                    color="danger"
                    className="tiles-accordion-delete"
                    disabled={users.length > 0}
                    onClick={() => setDraft(d => d.filter(x => x.id !== p.id))}
                  >
                    Delete
                  </Tooltip>
                </div>
                {isOpen && (
                  <div className="tiles-accordion-body">
                    <div className="modal-form">
                      <label className="modal-label">
                        Name
                        <input className="modal-input" value={p.name} onChange={e => replace({ ...p, name: e.target.value })} />
                      </label>
                      {p.type === 'text' ? (<>
                        {TEXT_FIELDS.map(f => (
                          <label key={f.key} className="modal-label">
                            {f.label}
                            <input
                              className="modal-input"
                              type={f.secret ? 'password' : 'text'}
                              placeholder={f.placeholder}
                              value={p[f.key]}
                              onChange={e => replace({ ...p, [f.key]: e.target.value })}
                            />
                          </label>
                        ))}
                        <StringList label="Models" placeholder="openai/gpt-oss-20b" values={p.models} onChange={models => replace({ ...p, models })} />
                      </>) : (<>
                        {AUDIO_FIELDS.map(f => (
                          <label key={f.key} className="modal-label">
                            {f.label}
                            <input
                              className="modal-input"
                              placeholder={f.placeholder}
                              value={p[f.key]}
                              onChange={e => replace({ ...p, [f.key]: e.target.value })}
                            />
                          </label>
                        ))}
                        <StringList label="Voices" placeholder="bella" values={p.voices} onChange={voices => replace({ ...p, voices })} />
                      </>)}
                      <ParamList params={p.params} onChange={params => replace({ ...p, params })} />
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </AdminPageShell>
  );
}
