// /setup (docs/CO-GM.md "Discord bot"): Select fields for the voice channel, then each person on the call and the seat
// they play — the GM or a hero. Each pick saves at once.
import { describe, expect, it } from 'vitest';
import { ComponentType } from 'discord.js';
import { DISCORD_GM, type DiscordMapping } from 'shared';
import { IDS, NOT_RECORDED, handleSetup, pickSeat, setupView, type SetupView } from './setup.ts';

const SEATS = [{ id: DISCORD_GM, name: 'Game Master' }, { id: 'aria', name: 'Aria' }];

describe('the setup view', () => {
  it('has a voice channel select, a person select and a seat select with every seat', () => {
    const view = setupView(SEATS, { channelId: 'c9', speakers: {} }, null);
    const [channel, person, seat] = view.components.map(r => r.toJSON().components[0]!);
    expect(channel).toMatchObject({ type: ComponentType.ChannelSelect, custom_id: IDS.channel, default_values: [{ id: 'c9', type: 'channel' }] });
    expect(person).toMatchObject({ type: ComponentType.UserSelect, custom_id: IDS.person });
    expect(seat).toMatchObject({ type: ComponentType.StringSelect, custom_id: IDS.seat, disabled: true });
    expect((seat as { options: { label: string; value: string }[] }).options.map(o => [o.label, o.value])).toEqual([
      ['Game Master', DISCORD_GM], ['Aria', 'aria'], ['Not recorded', NOT_RECORDED],
    ]);
  });

  it('lists who plays what, and opens the seat select once a person is picked', () => {
    const view = setupView(SEATS, { speakers: { u1: 'aria', u2: DISCORD_GM } }, 'u1');
    expect(view.content).toContain('<@u1> plays Aria');
    expect(view.content).toContain('<@u2> plays Game Master');
    expect(view.content).toContain('Picking a seat for <@u1>');
    const seat = view.components[2]!.toJSON().components[0] as { disabled?: boolean; options: { value: string; default?: boolean }[] };
    expect(seat.disabled).toBe(false);
    expect(seat.options.find(o => o.value === 'aria')?.default).toBe(true);
  });

  it('says nobody is set up yet', () => {
    expect(setupView(SEATS, { speakers: {} }, null).content).toContain('Nobody is set up yet.');
  });
});

describe('picking a seat', () => {
  it('sets, changes and clears one person\'s seat, leaving the rest', () => {
    const m = { channelId: 'c', speakers: { u2: DISCORD_GM } };
    expect(pickSeat(m, 'u1', 'aria')).toEqual({ channelId: 'c', speakers: { u2: DISCORD_GM, u1: 'aria' } });
    expect(pickSeat(m, 'u2', NOT_RECORDED)).toEqual({ channelId: 'c', speakers: {} });
  });
});

describe('the setup flow', () => {
  const fakeApi = () => {
    let mapping: DiscordMapping = { speakers: {} };
    return {
      saved: [] as DiscordMapping[],
      roster: async () => SEATS,
      mapping: async () => mapping,
      async saveMapping(m: DiscordMapping) { this.saved.push(m); mapping = m; return m; },
    };
  };
  const on = (customId: string, value: string, shown: unknown[]) => ({
    kind: 'select' as const, customId, values: [value], messageId: 'm1',
    reply: async (v: unknown) => shown.push(v), update: async (v: unknown) => shown.push(v),
  });

  it('opens on /setup, then a person and a seat saves who plays what', async () => {
    const api = fakeApi();
    const shown: SetupView[] = [];
    await handleSetup({ ...on('', '', shown), kind: 'command' }, api as never);
    expect(shown[0]!.content).toContain('Nobody is set up yet.');
    await handleSetup(on(IDS.channel, 'c1', shown), api as never);
    await handleSetup(on(IDS.person, 'u7', shown), api as never);
    await handleSetup(on(IDS.seat, 'aria', shown), api as never);
    expect(api.saved.at(-1)).toEqual({ channelId: 'c1', speakers: { u7: 'aria' } });
    expect(shown.at(-1)!.content).toContain('<@u7> plays Aria');
  });

  it('says why when the game refuses', async () => {
    const shown: unknown[] = [];
    await handleSetup({ ...on('', '', shown), kind: 'command' }, { roster: async () => { throw new Error('Unknown bot key'); }, mapping: async () => ({}) } as never);
    expect(shown).toEqual(['Setup failed: Unknown bot key']);
  });
});
