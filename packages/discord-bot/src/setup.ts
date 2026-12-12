import {
  ActionRowBuilder, ChannelSelectMenuBuilder, ChannelType, StringSelectMenuBuilder, UserSelectMenuBuilder,
  type MessageActionRowComponentBuilder,
} from 'discord.js';
import type { DiscordMapping, DiscordSeat } from 'shared';
import type { GameApi } from './api.ts';

// /setup (docs/CO-GM.md "Discord bot"): Select fields for the voice channel the bot joins, then each person on the call
// and the seat they play — the GM or a hero. Every pick saves to the game at once (api discord/routes.ts).

export const IDS = { channel: 'setup:channel', person: 'setup:person', seat: 'setup:seat' } as const;
/** The seat select's "stop recording this person". */
export const NOT_RECORDED = 'none';

export interface SetupView {
  content: string;
  components: ActionRowBuilder<MessageActionRowComponentBuilder>[];
}

const row = (c: MessageActionRowComponentBuilder) => new ActionRowBuilder<MessageActionRowComponentBuilder>().addComponents(c);

export function setupView(seats: DiscordSeat[], mapping: DiscordMapping, person: string | null): SetupView {
  const nameOf = (id: string) => seats.find(s => s.id === id)?.name ?? 'someone who left the game';
  const who = Object.entries(mapping.speakers).map(([user, seat]) => `<@${user}> plays ${nameOf(seat)}`);
  const content = [
    '**Who is who on the call.** Only people set up here are recorded.',
    who.length ? who.join('\n') : 'Nobody is set up yet.',
    person ? `Picking a seat for <@${person}>.` : 'Pick a person, then the seat they play.',
  ].join('\n\n');

  const channel = new ChannelSelectMenuBuilder().setCustomId(IDS.channel).setPlaceholder('Voice channel the bot joins')
    .setChannelTypes(ChannelType.GuildVoice, ChannelType.GuildStageVoice);
  if (mapping.channelId) channel.setDefaultChannels(mapping.channelId);
  const user = new UserSelectMenuBuilder().setCustomId(IDS.person).setPlaceholder('Person on the call');
  if (person) user.setDefaultUsers(person);
  const current = person ? mapping.speakers[person] : undefined;
  const seat = new StringSelectMenuBuilder().setCustomId(IDS.seat).setPlaceholder('Plays…').setDisabled(!person)
    .addOptions([...seats.map(s => ({ label: s.name, value: s.id })), { label: 'Not recorded', value: NOT_RECORDED }]
      .map(o => ({ ...o, default: o.value === current })));
  return { content, components: [row(channel), row(user), row(seat)] };
}

export function pickSeat(mapping: DiscordMapping, person: string, seat: string): DiscordMapping {
  const { [person]: _, ...rest } = mapping.speakers;
  return { ...mapping, speakers: seat === NOT_RECORDED ? rest : { ...rest, [person]: seat } };
}

/** What the handler needs from a Discord interaction (index.ts adapts the real ones). */
export interface SetupInteraction {
  kind: 'command' | 'select';
  customId: string;
  values: string[];
  /** The setup message a select sits on — its picked person is remembered per message. */
  messageId: string;
  reply: (view: SetupView | string) => Promise<unknown>;
  update: (view: SetupView) => Promise<unknown>;
}

const picked = new Map<string, string>();

export async function handleSetup(i: SetupInteraction, api: GameApi): Promise<void> {
  try {
    const [seats, mapping] = await Promise.all([api.roster(), api.mapping()]);
    if (i.kind === 'command') { await i.reply(setupView(seats, mapping, null)); return; }
    const value = i.values[0];
    if (!value) return;
    let next = mapping;
    if (i.customId === IDS.channel) next = await api.saveMapping({ ...mapping, channelId: value });
    if (i.customId === IDS.person) picked.set(i.messageId, value);
    const person = picked.get(i.messageId) ?? null;
    if (i.customId === IDS.seat && person) next = await api.saveMapping(pickSeat(mapping, person, value));
    await i.update(setupView(seats, next, person));
  } catch (err) {
    await i.reply(`Setup failed: ${(err as Error).message}`).catch(() => {});
  }
}
