// Every admin request in the client proves itself the same way: through adminTokenHeader(). This scans
// the source so a page that builds its own header (or still sends the old shared password) fails here,
// including the ones whose admin requests only fire on a click and so aren't reached by AdminLayout.test.tsx.
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { adminTokenHeader } from './adminAuth.ts';

const SRC = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return sourceFiles(full);
    return /\.(ts|tsx)$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [full] : [];
  });
}
const files = sourceFiles(SRC).map(f => ({ name: path.relative(SRC, f).replace(/\\/g, '/'), source: fs.readFileSync(f, 'utf8') }));

// Every file that sent the shared admin password before the account-password migration (PlotHooksTab.tsx and
// AdminPuzzlesPage.tsx now call through poolViews.tsx).
const ADMIN_CALLERS = [
  'AdminCampaignsPage.tsx', 'AdminContentSourcesPage.tsx', 'AdminFacesPage.tsx', 'AdminJukeboxPage.tsx', 'AdminLoadingPage.tsx',
  'AdminModulesPage.tsx', 'AdminTilesPage.tsx', 'AiWorkflowsPage.tsx', 'ApiKeysSidebar.tsx', 'BestiaryTab.tsx',
  'CreateIconsModal.tsx', 'CustomProvidersPage.tsx', 'DeleteResourcesModal.tsx', 'GeneratePropsSidebar.tsx', 'GenerateTilesetModal.tsx',
  'ItemDetailSidebar.tsx', 'narration.ts', 'poolViews.tsx', 'PreviewCellsModal.tsx', 'SettingsSidebar.tsx', 'UploadModuleModal.tsx',
];

describe('admin credential in the client', () => {
  it('adminTokenHeader carries the token in x-admin-token', () => {
    expect(adminTokenHeader('abc')).toEqual({ 'x-admin-token': 'abc' });
  });

  it.each(files.map(f => [f.name, f.source] as const))('%s never sends the old shared password header', (_name, source) => {
    expect(source).not.toContain('x-admin-password');
  });

  it.each(files.filter(f => f.name !== 'adminAuth.ts').map(f => [f.name, f.source] as const))(
    '%s never builds the token header itself', (_name, source) => {
      expect(source).not.toContain('x-admin-token');
    });

  it.each(ADMIN_CALLERS)('%s sends it through adminTokenHeader', (name) => {
    const file = files.find(f => f.name === name);
    expect(file, `${name} missing`).toBeDefined();
    expect(file!.source).toMatch(/adminTokenHeader\(/);
  });

  it('the in-app admin password setting is gone', () => {
    for (const f of files) expect(f.source, f.name).not.toMatch(/adminPassword/);
  });
});
