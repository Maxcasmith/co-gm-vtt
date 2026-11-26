import { useState, type FormEvent } from 'react';
import {
  BUG_REPORT_ATTACHMENT_TYPES, BUG_REPORT_CATEGORIES, BUG_REPORT_MAX_ATTACHMENTS, BUG_REPORT_MAX_ATTACHMENT_BYTES, BugReportInput,
  type BugReportAttachmentInput,
} from 'shared';
import { Button } from '../../components/Button/Button';
import { FileUploader } from '../../components/FileUploader/FileUploader';
import { Tome } from '../../components/Tome/Tome';
import { readUserSession } from '../../api/userSession';
import api from '../../api/client';
import './ReportBug.css';

// Bug reports and suggestions from signed-in players (POST /api/bug-reports). Fields modelled on
// Solasta II's support form, cut down to what this app needs. Submission only — no staff queue yet.

const CATEGORY_LABELS: Record<(typeof BUG_REPORT_CATEGORIES)[number], string> = {
  character_creation: 'Character creation',
  exploration: 'Exploration / Narration (AI DM)',
  combat: 'Combat',
  rules: 'D&D rules',
  spells_features: 'Spells & features',
  items_loot: 'Items / Loot',
  dungeons: 'Dungeons',
  npcs_dialogue: 'NPCs / Dialogue',
  downtime_calendar: 'Downtime / Calendar',
  ui_menus: 'UI / Menus',
  ai_providers: 'AI providers / models',
  account_billing: 'Account / Billing',
  performance_crash: 'Performance / Crash',
  other: 'Other',
};

type FormState = Required<Omit<BugReportInput, 'attachments' | 'importance'>> & { importance: NonNullable<BugReportInput['importance']> | '' };

function blankForm(): FormState {
  const products = readUserSession()?.products ?? [];
  return {
    type: 'bug',
    summary: '',
    description: '',
    steps: '',
    frequency: 'always',
    category: 'other',
    playMode: 'solo',
    edition: products.includes('cloud') || !products.includes('desktop') ? 'cloud' : 'desktop',
    appVersion: __APP_VERSION__,
    aiModel: '',
    campaignName: '',
    importance: '',
  };
}

// Windows often reports .log/.txt files with no MIME type.
function contentTypeOf(file: File): string {
  if (file.type) return file.type;
  return /\.(log|txt)$/i.test(file.name) ? 'text/plain' : 'application/octet-stream';
}

function readBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

function fileProblem(files: File[]): string | null {
  if (files.length > BUG_REPORT_MAX_ATTACHMENTS) return `Attach at most ${BUG_REPORT_MAX_ATTACHMENTS} files.`;
  const tooBig = files.find(f => f.size > BUG_REPORT_MAX_ATTACHMENT_BYTES);
  if (tooBig) return `${tooBig.name} is over 5 MB.`;
  const badType = files.find(f => !(BUG_REPORT_ATTACHMENT_TYPES as readonly string[]).includes(contentTypeOf(f)));
  if (badType) return `${badType.name} isn't a supported file type.`;
  return null;
}

export function ReportBug() {
  const [form, setForm] = useState<FormState>(blankForm);
  const [files, setFiles] = useState<File[]>([]);
  const [uploaderKey, setUploaderKey] = useState(0);
  const [errors, setErrors] = useState<Record<string, string[] | undefined>>({});
  const [error, setError] = useState<string | null>(null);
  const [sentId, setSentId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (field: keyof FormState) => (e: { target: { value: string } }) => setForm(f => ({ ...f, [field]: e.target.value }));
  const isBug = form.type === 'bug';

  async function submit(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setSentId(null);
    const problem = fileProblem(files);
    if (problem) {
      setError(problem);
      return;
    }
    setBusy(true);
    try {
      const attachments: BugReportAttachmentInput[] = await Promise.all(
        files.map(async f => ({ fileName: f.name, contentType: contentTypeOf(f) as BugReportAttachmentInput['contentType'], base64: await readBase64(f) })),
      );
      const input: BugReportInput = { ...form, importance: form.importance || null, attachments };
      const parsed = BugReportInput.safeParse(input);
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map(i => [String(i.path[0]), [i.message]])));
        setError('Some fields need fixing.');
        return;
      }
      setErrors({});
      const id = await api.bugReports.create(input);
      setSentId(id);
      setForm(blankForm());
      setFiles([]);
      setUploaderKey(k => k + 1); // FileUploader keeps its own list — remount to clear it
    } catch (err) {
      setError((err as { message?: string }).message ?? "Couldn't send your report.");
    } finally {
      setBusy(false);
    }
  }

  const fieldError = (name: string) => errors[name]?.[0] && <span className="report-bug--field-error">{errors[name]![0]}</span>;

  return (
    <Tome title="Report a bug" subtitle={`Found something broken, or have an idea? Tell us. Version ${__APP_VERSION__} (alpha).`}>
      <section className="tome--section">
        <form className="report-bug--form" onSubmit={submit} noValidate>
          <fieldset className="report-bug--field report-bug--wide">
            <legend>Type</legend>
            <div className="report-bug--choices">
              <label><input type="radio" name="type" value="bug" checked={isBug} onChange={set('type')} /> Bug / issue</label>
              <label><input type="radio" name="type" value="suggestion" checked={!isBug} onChange={set('type')} /> Suggestion / feedback</label>
            </div>
          </fieldset>

          <label className="report-bug--field report-bug--wide">
            <span>Summary</span>
            <input name="summary" maxLength={200} value={form.summary} onChange={set('summary')} />
            {fieldError('summary')}
          </label>

          <label className="report-bug--field">
            <span>Category</span>
            <select name="category" value={form.category} onChange={set('category')}>
              {BUG_REPORT_CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_LABELS[c]}</option>)}
            </select>
          </label>
          <label className="report-bug--field">
            <span>Edition</span>
            <select name="edition" value={form.edition} onChange={set('edition')}>
              <option value="cloud">Web & Cloud</option>
              <option value="desktop">Desktop</option>
            </select>
          </label>
          <label className="report-bug--field">
            <span>Players</span>
            <select name="playMode" value={form.playMode} onChange={set('playMode')}>
              <option value="solo">Solo</option>
              <option value="multiplayer">Multiplayer</option>
            </select>
          </label>
          <label className="report-bug--field">
            <span>App version</span>
            <input name="appVersion" maxLength={40} value={form.appVersion} onChange={set('appVersion')} />
            {fieldError('appVersion')}
          </label>

          <label className="report-bug--field report-bug--wide">
            <span>Description</span>
            <textarea name="description" rows={5} maxLength={5000} value={form.description} onChange={set('description')} />
            {fieldError('description')}
          </label>

          {isBug && (
            <label className="report-bug--field report-bug--wide">
              <span>Steps to reproduce (what you did just before it happened)</span>
              <textarea name="steps" rows={4} maxLength={5000} value={form.steps} onChange={set('steps')} />
              {fieldError('steps')}
            </label>
          )}

          <label className="report-bug--field">
            <span>Does it happen every time?</span>
            <select name="frequency" value={form.frequency} onChange={set('frequency')}>
              <option value="always">Every time</option>
              <option value="sometimes">Sometimes</option>
              <option value="once">Only once</option>
            </select>
          </label>
          <label className="report-bug--field">
            <span>Importance (optional)</span>
            <select name="importance" value={form.importance} onChange={set('importance')}>
              <option value="">Not sure</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>
          </label>
          <label className="report-bug--field">
            <span>AI model (optional)</span>
            <input name="aiModel" maxLength={200} value={form.aiModel} onChange={set('aiModel')} />
          </label>
          <label className="report-bug--field">
            <span>Campaign name (optional)</span>
            <input name="campaignName" maxLength={200} value={form.campaignName} onChange={set('campaignName')} />
          </label>

          <div className="report-bug--wide">
            <FileUploader
              key={uploaderKey}
              name="attachments"
              label={`Attachments (optional): screenshots, short videos, logs, campaign exports. Up to ${BUG_REPORT_MAX_ATTACHMENTS} files, 5 MB each.`}
              multi
              accept={[...BUG_REPORT_ATTACHMENT_TYPES, '.log', '.txt'].join(',')}
              onFilesChange={setFiles}
            />
          </div>

          <div className="report-bug--wide">
            <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</Button>
          </div>
        </form>
        {error && <p className="report-bug--error" role="alert">{error}</p>}
        {sentId && <p className="report-bug--success" role="status">Thanks! Your report was sent (reference {sentId.slice(0, 8)}).</p>}
      </section>
    </Tome>
  );
}
