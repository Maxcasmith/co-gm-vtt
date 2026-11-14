// Prompt fragments shared by director.ts and adaptation.ts. No imports: keep it a leaf — adaptation.ts reads these at
// load time, and director.ts sits in an import cycle with it (director → dungeon/index → story → adaptation).
export const DETAIL_TEXT = 'a lasting physical change anyone standing in that room would now see, hear or smell: one plain sentence, under 25 words. Never a creature or person (creatures come and go only by MOVE, SPAWN or LEAVE), a feeling or intention, what something secretly is, where something is kept, or a party member. Never a door opening, shutting or giving way (only DOOR changes a door)';
export const NO_PRONOUNS = 'Never call a party member he, she, him or her: use their name.';
