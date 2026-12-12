// Registers the bot's /setup command with Discord. Run once after making the Discord app: pnpm register.
import 'dotenv/config';
import { PermissionFlagsBits, REST, Routes, SlashCommandBuilder } from 'discord.js';
import { readConfig } from './config.ts';

const cfg = readConfig(process.env);
const setup = new SlashCommandBuilder().setName('setup').setDescription('Who is who on the call: the GM and each hero')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild);
await new REST().setToken(cfg.token).put(Routes.applicationCommands(cfg.appId), { body: [setup.toJSON()] });
console.log('Registered /setup.');
