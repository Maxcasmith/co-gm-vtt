import { useState } from 'react';
import type { CustomImageProvider, ImageTier } from 'shared';
import { OPENAI_IMAGE_MODELS } from 'shared';
import { Button } from './components/Button/Button.tsx';
import { Tooltip } from './components/Tooltip/Tooltip.tsx';

const API = `http://${window.location.hostname}:3001`;

// A Custom Providers entry shares the provider <select> with OpenAI, told apart by this prefix (as AiWorkflowsPage's text chain does).
const CP = 'cp:';

type NodeStatus = 'neutral' | 'testing' | 'ok' | 'fail';

interface Props {
  models: ImageTier[];
  providers: CustomImageProvider[];
  hasOpenAIKey: boolean;
  onChange: (models: ImageTier[]) => void;
}

/** An image workflow's fallback chain (AI Workflows → Image): each image is drawn by the first card that can (api imageChain.ts). */
export function ImageChainEditor({ models, providers, hasOpenAIKey, onChange }: Props) {
  const [statuses, setStatuses] = useState<NodeStatus[]>([]);
  const [summary, setSummary] = useState('');
  const [testing, setTesting] = useState(false);

  function change(next: ImageTier[]) {
    onChange(next);
    setStatuses([]);
    setSummary('');
  }
  const set = (i: number, node: ImageTier) => change(models.map((n, j) => j === i ? node : n));
  const swap = (i: number, dir: -1 | 1) => change(models.map((n, j) => j === i ? models[i + dir]! : j === i + dir ? models[i]! : n));

  function selectProvider(i: number, value: string) {
    const cp = providers.find(p => CP + p.id === value);
    set(i, cp ? { provider: 'customProvider', providerId: cp.id, model: cp.models[0] ?? '' } : { provider: 'openai', model: OPENAI_IMAGE_MODELS[0] });
  }

  function setTimeoutSeconds(i: number, raw: string) {
    const { timeoutSeconds: _old, ...node } = models[i]!;
    const n = Number(raw);
    set(i, raw && n > 0 ? { ...node, timeoutSeconds: n } : node);
  }

  async function test() {
    setTesting(true);
    setStatuses(models.map(() => 'testing'));
    setSummary('');
    try {
      const res = await fetch(`${API}/api/config/test-image-chain`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ chain: models }) });
      const { results } = await res.json() as { results: ('ok' | 'fail')[] };
      setStatuses(results);
      const failed = models.filter((_, i) => results[i] === 'fail');
      setSummary(failed.length ? `${failed.length} of ${models.length} model${models.length === 1 ? '' : 's'} failed: ${failed.map(n => n.model).join(', ')}` : 'All models connected');
    } catch {
      setStatuses(models.map(() => 'fail'));
      setSummary('Test request failed');
    } finally {
      setTesting(false);
    }
  }

  return (
    <>
      <div className="chain-row">
        {models.map((node, i) => (
          <div className="chain-node-wrap" key={i}>
            <div className={`chain-node chain-node--${statuses[i] ?? 'neutral'}`}>
              <div className="chain-node-move">
                {i > 0 && <Button variant="ghost" aria-label="Move left" onClick={() => swap(i, -1)}>‹</Button>}
                {i < models.length - 1 && <Button variant="ghost" aria-label="Move right" onClick={() => swap(i, 1)}>›</Button>}
              </div>
              <select
                className="modal-select chain-node-select"
                aria-label="Image provider"
                value={node.provider === 'customProvider' ? CP + node.providerId : 'openai'}
                onChange={e => selectProvider(i, e.target.value)}
              >
                <option value="openai">OpenAI</option>
                {providers.map(p => <option key={p.id} value={CP + p.id}>{p.name}</option>)}
              </select>
              <select className="modal-select chain-node-select" aria-label="Image model" value={node.model} onChange={e => set(i, { ...node, model: e.target.value })}>
                {(node.provider === 'openai' ? [...OPENAI_IMAGE_MODELS] : providers.find(p => p.id === node.providerId)?.models ?? [node.model])
                  .map(m => <option key={m} value={m}>{m}</option>)}
              </select>
              <Tooltip text="Timeout in seconds — empty means no timeout"><input
                className="modal-input chain-node-timeout"
                type="number"
                min={1}
                placeholder="No timeout"
                value={node.timeoutSeconds ?? ''}
                onChange={e => setTimeoutSeconds(i, e.target.value)}
              /></Tooltip>
              <Button variant="outline" color="danger" size="sm" className="chain-node-remove" onClick={() => change(models.filter((_, j) => j !== i))}>Remove</Button>
            </div>
            <div className="chain-connector" />
          </div>
        ))}
        <Button variant="ghost" className="chain-node chain-node--empty" onClick={() => change([...models, { provider: 'openai', model: OPENAI_IMAGE_MODELS[0] }])}>
          <span className="chain-node-plus">+</span>
          <span>Add Model</span>
        </Button>
      </div>

      <div className="chain-test-row">
        <Button variant="ghost" className="btn-test" onClick={() => void test()} disabled={testing || !models.length}>
          {testing ? 'Testing…' : 'Test Connections'}
        </Button>
        {summary && <span className="chain-summary">{summary}</span>}
        {!hasOpenAIKey && models.some(m => m.provider === 'openai') && <span className="chain-summary">OpenAI cards are skipped until an OpenAI API key is saved.</span>}
      </div>
    </>
  );
}
