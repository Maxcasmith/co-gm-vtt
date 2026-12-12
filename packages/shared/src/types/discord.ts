/** The GM's own seat in a Discord speaker mapping — a hero's character id otherwise. */
export const DISCORD_GM = "gm";

/** One thing said aloud on the table's Discord call, written down by the bot (packages/discord-bot). */
export interface VoiceLine {
  /** The hero's name, or GM_SENDER for the GM — what the line goes into the chat log under. */
  who: string;
  text: string;
  /** When it was said (ms since epoch) — the chat log is merged by it. */
  at: number;
}

/** Who is who on the call: Discord user id -> a character id, or DISCORD_GM. */
export interface DiscordMapping {
  /** The voice channel the bot joins when the session starts. */
  channelId?: string;
  speakers: Record<string, string>;
}

/** A seat the bot's setup offers in its Select field. */
export interface DiscordSeat {
  id: string;
  name: string;
}
