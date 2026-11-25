// Tips shown on the loading screens (LoadingShowcase). `combat` while an encounter is being built,
// `dungeon` while a map is generating. Every tip must describe a feature that exists — check before adding.
export type LoadingTipKind = 'combat' | 'dungeon';

export const LOADING_TIPS: Record<LoadingTipKind, string[]> = {
  combat: [
    'Right-click an enemy while aiming an attack to open its body parts. Striking different parts has different effects on the creature.',
    'Hover an enemy while aiming to see your chance to hit — and whether it has cover.',
    'Cover matters. A target behind total cover cannot be hit at all, so reposition first.',
    'Not every fight has to end in blood. Talk to a beaten foe and it may surrender.',
    'Enemies break and flee when the fight turns against them.',
    'The battlefield is yours to use — describe what you do with the room, not just your weapon.',
    'Bosses have tells. Watch what they do before they unleash their worst.',
    'Disengage before you walk away, or your foes get a free swing as you leave.',
  ],
  dungeon: [
    'Double-tap Space to open the command palette.',
    'Double-tap Space, then Q, to open your quest log.',
    'Double-tap Space, then J, to open your journal.',
    'Double-tap Space, then N, to jot down notes.',
    'Double-tap Space, then D, to check the calendar.',
    'Rooms remember what happens in them. What you break stays broken.',
    'Split the party into groups to cover more ground at once.',
    'Rest when you can. Not every corridor ends in a friendly room.',
  ],
};
