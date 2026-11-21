import type { Reminder } from 'shared';
import { cleanReminder, deleteReminder, learnedEvents, readReminders, saveReminder } from '@/reminders.ts';
import { logError } from '@/logger.ts';
import type { JoinContext } from './context.ts';

// A player's own reminders: sent when the calendar asks, and back to this socket after each change. The party's
// learned story events ride along on their own ask. Open between sessions.
export function registerReminderHandlers(ctx: JoinContext): void {
  const { socket, campaignId, charId } = ctx;
  const send = (p: Promise<Reminder[]>) => p.then(list => socket.emit('reminder:list', list)).catch(err => logError('reminders', err));

  socket.on('reminder:get', () => void send(readReminders(campaignId, charId)));

  socket.on('calendar:events:get', () => {
    learnedEvents(campaignId).then(list => socket.emit('calendar:events', list)).catch(err => logError('calendar:events', err));
  });

  socket.on('reminder:save', raw => {
    const input = cleanReminder(raw);
    if (input) void send(saveReminder(campaignId, charId, input));
  });

  socket.on('reminder:delete', payload => {
    if (typeof payload?.id === 'string') void send(deleteReminder(campaignId, charId, payload.id));
  });
}
