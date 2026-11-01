// Rations: a Long Rest eats one (house rule, Max 2026-11-01). With none, the rest still happens but
// doesn't take off its Exhaustion level, and going hungry adds one — a net level worse than fed.

/** "Rations", "Rations (1 day)", "Ration" — anything the inventory calls a day's rations. */
export const isRation = (item: { name: string }): boolean => /^rations?\b/i.test(item.name.trim());

/** Days of rations a character carries. */
export const rationCount = (c: { inventory?: Array<{ name: string; quantity?: number | undefined }> | undefined }): number =>
  (c.inventory ?? []).filter(isRation).reduce((n, i) => n + (i.quantity ?? 1), 0);
