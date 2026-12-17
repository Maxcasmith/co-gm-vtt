// The world editors (docs/CO-GM.md, chunk 3): the GM writes people, places, factions and lore by hand or with the AI,
// and picks which players know each one (their codex).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { GmNpcForm } from 'shared';
vi.mock('../character-creation/ImageCropModal.tsx', () => ({
  default: ({ file, onConfirm }: { file: File | null; onConfirm: (b: string) => void }) => (file ? <button type="button" onClick={() => onConfirm('Y3JvcHBlZA==')}>Use Crop</button> : null),
}));
import WorldEditor from './WorldEditor.tsx';
import { factionColour } from './drawFactions.ts';
import GmNpcs from './GmNpcs.tsx';
import GmNpcsAi from './GmNpcsAi.tsx';
import { useWorldEditor } from './useWorldEditor.ts';

const odile: GmNpcForm = {
  name: 'Odile Varn', role: 'Ferry keeper', race: 'human', gender: 'Female', occupation: 'Ferrywoman', foundAt: 'the-low-ferry',
  personality: 'Careful.', motivation: 'Keep the ferry.', secret: 'Smuggles letters.', faction: 'Independent', crossFactionTie: '', extra: '',
};
const guild = { name: 'The Rope Guild', description: 'Ferry keepers.', region: '', seat: '', goals: 'Every crossing.', methods: 'Tolls.', extra: '' };
const HALE = { ...odile, name: 'Hale Morrow', role: 'Toll collector' };

let calls: { url: string; method: string; body?: Record<string, unknown> }[] = [];
let refuseDelete = false;
const reply = (url: string, method: string, body?: Record<string, unknown>): [number, unknown] => {
  if (method === 'DELETE') return refuseDelete ? [400, { error: 'Still linked from: quest Cross the river. Change those first' }] : [200, { ok: true }];
  if (url.endsWith('/gm/world/ai')) {
    const b = body as { part: string; field?: string; form?: object };
    if (b.part === 'factionNpcs' || b.part === 'people') return [200, { forms: [HALE, { ...HALE, name: 'Bry Tallow' }, { ...HALE, name: 'Ness Ock' }] }];
    if (b.part === 'rival') return [200, { forms: [{ ...guild, name: 'The Bridge Builders' }] }];
    if (b.part === 'field') return [200, { forms: [{ ...b.form, [b.field!]: 'Owes the guild a life.' }] }];
    return [200, { forms: [HALE] }];
  }
  if (url.endsWith('/gm/encounters/portrait')) return [200, { url: '/api/campaigns/vale/gm/uploads/drawn.webp' }];
  if (url.endsWith('/gm/world/lore')) return [200, method === 'PUT' ? { ok: true } : { Overview: 'A wet land.', 'Current State': '', Hooks: '', History: '', 'Trade Routes': '', Countdown: '' }];
  if (url.endsWith('/gm/codex')) return [200, { 'npc/odile-varn': ['Bex'] }];
  if (url.includes('/gm/faces?')) return [200, url.includes('race=human') ? ['/api/npc-faces/Human/Female/s1/face_01.jpg', '/api/npc-faces/Human/Female/s1/face_02.jpg'] : []];
  if (url.endsWith('/gm/uploads')) return [200, { file: 'up.webp', url: '/api/campaigns/vale/gm/uploads/up.webp' }];
  if (method === 'POST') return [200, { slug: (body as { slug?: string }).slug || 'new-slug' }];
  if (url.endsWith('/gm/world/npc')) return [200, [
    { kind: 'npc', slug: 'odile-varn', name: 'Odile Varn' },
    { kind: 'npc', slug: 'hale-morrow', name: 'Hale Morrow', role: 'Toll collector', faction: 'The Rope Guild', portrait: '/faces/hale.png' },
  ]];
  if (url.endsWith('/gm/world/location')) return [200, [{ kind: 'location', slug: 'the-low-ferry', name: 'The Low Ferry' }]];
  if (url.endsWith('/gm/world/faction')) return [200, [{ kind: 'faction', slug: 'the-rope-guild', name: 'The Rope Guild' }]];
  if (url.endsWith('/gm/world/npc/odile-varn')) return [200, { kind: 'npc', slug: 'odile-varn', form: odile, notes: 'Hums.' }];
  if (url.endsWith('/gm/world/faction/the-rope-guild')) return [200, { kind: 'faction', slug: 'the-rope-guild', form: guild, notes: '' }];
  return [200, {}];
};
beforeEach(() => {
  calls = []; refuseDelete = false;
  vi.stubGlobal('fetch', vi.fn((url: string, init?: RequestInit) => {
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ url, method, body });
    const [status, json] = reply(url, method, body);
    return Promise.resolve(new Response(JSON.stringify(json), { status, headers: { 'Content-Type': 'application/json' } }));
  }));
});
afterEach(() => vi.unstubAllGlobals());

const onReveal = vi.fn();
/** The lore as the game page holds it: the page owns the editor. */
function Lore() {
  const w = useWorldEditor('vale', 'web', onReveal, 'lore');
  return <WorldEditor w={w} players={['Aria', 'Bex']} />;
}
/** The NPCs and Factions window as the game page lays it out: both editors, the page's. */
function Npcs({ aiOn }: { aiOn: boolean }) {
  const npcs = useWorldEditor('vale', 'web', onReveal, 'npc');
  const factions = useWorldEditor('vale', 'web', onReveal, 'faction');
  return (
    <>
      <GmNpcs npcs={npcs} factions={factions} people={npcs.lists.npc} folder={null} onAll={() => {}} players={['Aria', 'Bex']} />
      {/* Its tools, as the Context window shows them. */}
      <section aria-label="Context"><GmNpcsAi npcs={npcs} factions={factions} npcsOn={aiOn} factionsOn={aiOn} portraitsOn={aiOn} /></section>
    </>
  );
}
const openNpcs = (aiOn = false) => render(<Npcs aiOn={aiOn} />);
const open = openNpcs;
const factionCard = async (name: string) => within(await screen.findByRole('region', { name: 'Factions' })).findByRole('button', { name });
const posted = (path: string) => calls.filter(c => c.method === 'POST' && c.url.endsWith(path));

describe('the NPCs tab', () => {
  it('shows every person as a card, grouped by faction, the unaffiliated last', async () => {
    openNpcs();
    const guild = await screen.findByRole('region', { name: 'The Rope Guild' });
    expect(within(guild).getByRole('button', { name: /^Hale Morrow/ })).toHaveTextContent('Toll collector');
    expect(guild.querySelector('img')).toHaveAttribute('src', expect.stringMatching(/^http.*\/faces\/hale\.png$/));
    const groups = screen.getAllByRole('heading', { level: 3 }).map(h => h.textContent);
    expect(groups).toEqual(['The Rope Guild', 'Independent']);
  });

  it('has the people over the factions, each with its New button, and the form of the one opened last beside them', async () => {
    const user = userEvent.setup();
    openNpcs();
    expect(within(await screen.findByRole('region', { name: 'NPCs' })).getByRole('button', { name: 'New Person' })).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Factions' })).getByRole('button', { name: 'New Faction' })).toBeInTheDocument();
    expect(screen.getByText('Pick a person or a faction, or make a new one.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    expect(await within(screen.getByRole('region', { name: 'NPC' })).findByLabelText('Role')).toBeInTheDocument();
    await user.click(await factionCard('The Rope Guild'));
    expect(await within(screen.getByRole('region', { name: 'Faction' })).findByLabelText('Map colour')).toBeInTheDocument();
    expect(screen.queryByLabelText('Role')).toBeNull();
  });
});

describe('people and factions', () => {
  it("writes a new NPC: no Save until it has a name, and it posts every field", async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: 'New Person' }));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    await user.type(screen.getByLabelText('Name'), 'Hale Morrow');
    await user.type(screen.getByLabelText('Secret'), 'Skims the tolls.');
    // Found at is where they're placed (a settlement's building), never picked here.
    expect(screen.getByLabelText('Found at')).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')).toHaveLength(1));
    expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ form: { name: 'Hale Morrow', secret: 'Skims the tolls.', foundAt: '', role: '' } });
  });

  it('opens one, edits it and saves over it, with its notes', async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const role = await screen.findByLabelText('Role');
    await user.clear(role);
    await user.type(role, 'Toll keeper');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')).toHaveLength(1));
    expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ slug: 'odile-varn', form: { role: 'Toll keeper', secret: 'Smuggles letters.' }, notes: 'Hums.' });
  });

  it('keeps the raw notes behind Edit Notes, and saves what is written there', async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    await user.click(await screen.findByRole('button', { name: 'Edit Notes' }));
    await user.type(screen.getByLabelText('Notes'), ' Loudly.');
    await user.click(screen.getByRole('button', { name: 'Hide Notes' }));
    expect(screen.queryByLabelText('Notes')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')[0]?.body).toMatchObject({ notes: 'Hums. Loudly.' }));
  });

  it("picks a person's race, gender and faction from lists, keeping a value that isn't on them", async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const faction = await screen.findByRole('combobox', { name: 'Faction' });
    expect(within(faction).getAllByRole('option').map(o => o.textContent)).toEqual(['—', 'Independent', 'The Rope Guild']);
    expect(faction).toHaveValue('Independent');
    expect(screen.getByRole('combobox', { name: 'Gender' })).toHaveValue('Female');
    expect(screen.getByRole('combobox', { name: 'Race' })).toHaveValue('Human');
    expect(within(screen.getByRole('combobox', { name: 'Race' })).queryByRole('option', { name: 'human' })).toBeNull();
    expect(screen.getByLabelText('Tie to another faction').tagName).toBe('TEXTAREA');
    await user.selectOptions(faction, 'The Rope Guild');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ form: { faction: 'The Rope Guild' } }));
  });

  it("uploads a person's picture at the top of the form, cropped, and saves it with them", async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const form = await screen.findByRole('region', { name: 'NPC' });
    expect(await within(form).findByText('+ Picture')).toBeInTheDocument();
    expect(within(form).getAllByRole('textbox')[0]).toBe(within(form).getByLabelText('Name'));
    await user.upload(within(form).getByLabelText('Picture'), new File(['x'], 'odile.png', { type: 'image/png' }));
    await user.click(screen.getByRole('button', { name: 'Use Crop' }));
    expect(await within(form).findByRole('img', { name: 'Odile Varn picture' })).toHaveAttribute('src', expect.stringContaining('/gm/uploads/up.webp'));
    expect(posted('/gm/uploads')[0]!.body).toEqual({ base64image: 'Y3JvcHBlZA==' });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ form: { portrait: '/api/campaigns/vale/gm/uploads/up.webp' } }));
  });

  it("picks a face from the face set for their race and gender, and takes it off again", async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const form = await screen.findByRole('region', { name: 'NPC' });
    await user.click(await within(form).findByRole('button', { name: 'Pick a Face' }));
    expect(calls.some(c => c.url.includes('/gm/faces?race=human&gender=Female'))).toBe(true);
    await user.click(await within(form).findByRole('button', { name: 'Face 2' }));
    expect(within(form).getByRole('img', { name: 'Odile Varn picture' })).toHaveAttribute('src', expect.stringContaining('/Human/Female/s1/face_02.jpg'));
    expect(within(form).queryByRole('list', { name: 'Faces' })).toBeNull();
    await user.click(within(form).getByRole('button', { name: 'Remove Picture' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ form: { portrait: '' } }));
  });

  it("shows why a delete was refused", async () => {
    refuseDelete = true;
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: 'Delete Odile Varn' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Still linked from: quest Cross the river');
  });

  it('writes a new faction from its New button; places are made in the Settlements tab, not here', async () => {
    const user = userEvent.setup();
    open();
    expect(screen.queryByRole('tab', { name: 'Places' })).toBeNull();
    await user.click(within(await screen.findByRole('region', { name: 'Factions' })).getByRole('button', { name: 'New Faction' }));
    await user.type(within(screen.getByRole('region', { name: 'Faction' })).getByLabelText('Name'), 'The Salt Wives');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/faction')[0]!.body).toMatchObject({ form: { name: 'The Salt Wives' } }));
  });
});

describe('a faction', () => {
  it('picks its own map colour, saved with it', async () => {
    const user = userEvent.setup();
    open();
    await user.click(await factionCard('The Rope Guild'));
    const colour = await screen.findByLabelText('Map colour');
    expect(colour).toHaveValue(factionColour('the-rope-guild'));
    fireEvent.change(colour, { target: { value: '#123456' } });
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/faction')[0]!.body).toMatchObject({ slug: 'the-rope-guild', form: { name: 'The Rope Guild', colour: '#123456' } }));
  });
});

describe('the AI helpers', () => {
  it('are not offered with World Building off', async () => {
    openNpcs(false);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'New Person' }));
    expect(screen.queryByRole('button', { name: /^AI:/ })).toBeNull();
  });

  it("are in Context, not the form", async () => {
    const user = userEvent.setup();
    openNpcs(true);
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const form = await screen.findByRole('region', { name: 'NPC' });
    await within(form).findByLabelText('Role');
    expect(within(form).queryByRole('button', { name: /^AI:/ })).toBeNull();
    expect(within(screen.getByRole('region', { name: 'Context' })).getByRole('button', { name: 'AI: Fill Empty Fields' })).toBeInTheDocument();
  });

  it("write a new person from the GM's idea into the form, unsaved", async () => {
    const user = userEvent.setup();
    openNpcs(true);
    await user.type(await screen.findByLabelText('Idea for the AI'), 'a toll collector');
    await user.click(screen.getByRole('button', { name: 'AI: Write a Person' }));
    await waitFor(() => expect((screen.getByLabelText('Name') as HTMLInputElement).value).toBe('Hale Morrow'));
    expect(posted('/gm/world/ai')[0]!.body).toMatchObject({ kind: 'npc', part: 'whole', idea: 'a toll collector' });
    expect(posted('/gm/world/npc')).toHaveLength(0);
  });

  it("write a faction's people, each saved on its own", async () => {
    const user = userEvent.setup();
    open(true);
    await user.click(await factionCard('The Rope Guild'));
    await user.click(await screen.findByRole('button', { name: 'AI: Write Its People' }));
    const people = await screen.findByRole('region', { name: 'Written people' });
    expect(within(people).getByText(/Bry Tallow/)).toBeTruthy();
    await user.click(within(people).getByRole('button', { name: 'Save Hale Morrow' }));
    await waitFor(() => expect(posted('/gm/world/npc')).toHaveLength(1));
    expect(posted('/gm/world/npc')[0]!.body).toMatchObject({ form: { name: 'Hale Morrow' } });
  });

  it('write three people from an idea, each saved on its own', async () => {
    const user = userEvent.setup();
    openNpcs(true);
    await user.type(await screen.findByLabelText('Idea for the AI'), 'the night shift');
    await user.click(screen.getByRole('button', { name: 'AI: Write Three People' }));
    const people = await screen.findByRole('region', { name: 'Written people' });
    expect(within(people).getAllByRole('button', { name: /^Save / })).toHaveLength(3);
    expect(posted('/gm/world/ai')[0]!.body).toMatchObject({ kind: 'npc', part: 'people', idea: 'the night shift' });
  });

  it("write one field of the open person again, keeping the rest", async () => {
    const user = userEvent.setup();
    openNpcs(true);
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const tools = await screen.findByRole('region', { name: 'For Odile Varn' });
    await user.selectOptions(within(tools).getByLabelText('Field'), 'secret');
    await user.click(within(tools).getByRole('button', { name: 'AI: Write It Again' }));
    await waitFor(() => expect(screen.getByLabelText('Secret')).toHaveValue('Owes the guild a life.'));
    expect(screen.getByLabelText('Role')).toHaveValue('Ferry keeper');
    expect(posted('/gm/world/ai')[0]!.body).toMatchObject({ kind: 'npc', part: 'field', field: 'secret', form: { name: 'Odile Varn' } });
  });

  it("draw the open person's picture onto the form", async () => {
    const user = userEvent.setup();
    openNpcs(true);
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    await user.click(await within(await screen.findByRole('region', { name: 'For Odile Varn' })).findByRole('button', { name: 'AI: Draw Picture' }));
    expect(await screen.findByRole('img', { name: 'Odile Varn picture' })).toHaveAttribute('src', expect.stringContaining('/drawn.webp'));
    expect(posted('/gm/encounters/portrait')[0]!.body).toMatchObject({ name: 'Odile Varn', appearance: 'Female human Ferrywoman, Ferry keeper', isBoss: false });
  });

  it('write a rival to the open faction as a new one, leaving the open one alone', async () => {
    const user = userEvent.setup();
    open(true);
    await user.click(await factionCard('The Rope Guild'));
    await user.click(await screen.findByRole('button', { name: 'AI: Write a Rival' }));
    const form = await screen.findByRole('region', { name: 'Faction' });
    await waitFor(() => expect(within(form).getByLabelText('Name')).toHaveValue('The Bridge Builders'));
    await user.click(within(form).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(posted('/gm/world/faction')[0]!.body).not.toHaveProperty('slug'));
  });
});

describe('who knows it', () => {
  it('shows who knows the open entry and changes it', async () => {
    const user = userEvent.setup();
    openNpcs();
    await user.click(await screen.findByRole('button', { name: /^Odile Varn/ }));
    const aria = await screen.findByRole('button', { name: 'Aria knows it' });
    expect(aria).toHaveAttribute('aria-pressed', 'false');
    expect(screen.getByRole('button', { name: 'Bex knows it' })).toHaveAttribute('aria-pressed', 'true');
    await user.click(aria);
    expect(onReveal).toHaveBeenLastCalledWith('npc/odile-varn', ['Bex', 'Aria']);
    expect(screen.getByRole('button', { name: 'Aria knows it' })).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('lore', () => {
  it('writes a section', async () => {
    const user = userEvent.setup();
    render(<Lore />);
    const overview = await screen.findByLabelText('Overview');
    await waitFor(() => expect((overview as HTMLTextAreaElement).value).toBe('A wet land.'));
    await user.type(overview, ' Reeds everywhere.');
    await user.click(screen.getByRole('button', { name: 'Save Overview' }));
    await waitFor(() => expect(calls.some(c => c.method === 'PUT' && c.url.endsWith('/gm/world/lore'))).toBe(true));
    expect(calls.find(c => c.method === 'PUT')!.body).toEqual({ section: 'Overview', text: 'A wet land. Reeds everywhere.' });
  });
});
