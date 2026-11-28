// The storyboards' house art direction: one medium for every board with no portrait to set the style — hand-painted
// fantasy RPG art, watercolour and ink on canvas — with each campaign tone setting the mood and light on top of it.
// A board drawn from a hero's portrait keeps the portrait's medium and takes only the mood.
import type { CampaignGenre, GenreTone } from 'shared';

export const HOUSE_MEDIUM = 'Hand-painted fantasy tabletop-RPG illustration: watercolour washes and ink line on textured canvas, visible brushwork and soft bleeding edges, the colour pooling in the weave, the feel of classic adventure-book art. Never a photograph, a 3D render or a glossy digital painting.';

export const TONE_STYLE: Record<GenreTone, { mood: string; avoid: string }> = {
  horror: {
    mood: 'Gothic horror: low-key light with deep shadow over most of the frame, a desaturated, sickly palette (bone white, bruise purple, moss green, iron black), light from the moon, a candle, a lantern or a pale overcast sky, mist and decay, a sense that something is wrong.',
    avoid: 'bright sunlight, golden hour, clear blue sky, vivid or cheerful colour, lush green',
  },
  grim: {
    mood: 'Grim and gritty: overcast or smoky light, muted browns and greys, mud, wear and hardship, heavy shadow.',
    avoid: 'bright sunlight, glossy finish, vivid or cheerful colour',
  },
  standard: {
    mood: 'Heroic fantasy: natural, directional light, balanced colour, lived-in detail.',
    avoid: 'flat lighting',
  },
  whimsical: {
    mood: 'Storybook whimsy: soft, saturated colour, warm magical light, gentle shapes.',
    avoid: 'grim or gory detail, harsh shadow',
  },
};

export const toneStyle = (genre?: CampaignGenre) => TONE_STYLE[genre?.tone ?? 'standard'];

/** The art direction line for an image: the house medium unless a portrait sets it, then the tone's mood. */
export function artDirection(genre: CampaignGenre | undefined, portraitSetsStyle: boolean): string {
  const tone = toneStyle(genre);
  return `${portraitSetsStyle ? '' : `Art style: ${HOUSE_MEDIUM} `}Mood: ${tone.mood} Never ${tone.avoid}.`;
}

/** The words a dark tone's lighting must never use. */
export const OFF_TONE_LIGHT: Partial<Record<GenreTone, RegExp>> = {
  horror: /\b(?:golden|sunny|sunlit|sunshine|bright|vivid|vibrant|cheerful|clear sky|blue sky|warm sun|lush)\b/i,
  grim: /\b(?:golden|sunny|sunshine|vivid|vibrant|cheerful|glossy)\b/i,
};
