import { PROP_ART_ORIENTATION } from 'shared';
import type { CampaignGenre, DungeonMaterialSpec } from 'shared';
import { looksLines } from '../prompts.ts';

// materials must already be padded to exactly 16 entries (see dungeon/tilesets.ts's padMaterials)
// — a real DungeonMaterialSpec per used slot, plus a repeated one (marked `variantOf`) for any
// slot beyond the real count, cycling round-robin through the real materials so the crop grid
// stays a fixed 4x4 regardless of how many distinct materials this dungeon's rooms actually asked
// for, while every slot still renders as a genuine (if variant) texture instead of dead space.
export function buildDynamicTilesetPrompt(theme: string, materials: (DungeonMaterialSpec & { variantOf?: number })[]): string {
  const lines = materials.map((m, i) => m.variantOf
    ? `${i + 1}. **${m.key}** — a variant of #${m.variantOf}: the same material, must merge and tile seamlessly with it, but with a bit of extra visual variety (different crack/wear/stain pattern, slight tonal shift) so it doesn't read as an exact duplicate. ${m.description}`
    : `${i + 1}. **${m.key}** — ${m.description}`);

  // Explicit grid layout as a literal table (not just a numbered list) — the model was
  // misreading numbered-list order as loose ordering rather than fixed grid position, producing
  // materials in the wrong cells. Spelling out row/column position directly removes that ambiguity.
  const gridRows: string[] = [];
  for (let r = 0; r < 4; r++) {
    const cells = materials.slice(r * 4, r * 4 + 4).map(m => m.key);
    gridRows.push(`Row ${r + 1}: ${cells.join(' | ')}`);
  }
  const gridTable = gridRows.join('\n');

  return `Generate a **2D top-down seamless texture atlas** for a dungeon crawler.

# THEME

**${theme}**

The theme must strongly influence colour palette, material condition (wear, grime, damage), detailing, and interpretation of every material — but NEVER lighting. Do not render mood, atmosphere, or ambience as darkening, shadow, or vignette anywhere in the texture. A "${theme}" surface must still be lit completely flat and neutral — the theme lives entirely in what the material looks like, never in how it's lit.

The textures should clearly feel as though they belong to the specified theme through colour and material detail alone.

# OUTPUT

Create a single texture atlas:

* **4 columns**
* **4 rows**
* **16 textures**
* Each texture is **1:1 square**
* Every texture occupies exactly the same amount of space
* Complete atlas aspect ratio: **1:1**
* Target atlas size: **1024 × 1024**
* Target texture size: **256 × 256**

No gaps or padding between textures.

# GRID LAYOUT (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST contain exactly the material named at that position. Do not reorder, shift, merge, or drop any cell.

${gridTable}

# MATERIALS (detail for each — numbers match left-to-right, top-row-down reading order of the grid above)

${lines.join('\n\n')}

Each material must be immediately recognizable while being visually interpreted through **${theme}**. A variant slot must still clearly read as the same material as the one it's a variant of.

# TEXTURE REQUIREMENTS

Every texture must be a **flat, top-down material surface** designed for use as a repeating game texture.

Each individual texture must be **seamlessly tileable on both axes**.

The left edge must naturally continue into the right edge.

The top edge must naturally continue into the bottom edge.

Treat each texture as a sample of a larger continuous surface, **not as an individual physical tile or panel** — even a plank/board/brick material must have its planks/boards/bricks running continuously through the edges of the cell into whatever's next to it, not one complete plank/board/brick centered in its own cell with a shadow around it.

Brightness must be perfectly even across the ENTIRE texture, corner to corner — the center and the edges/corners of every texture must be the exact same brightness. This is the single most important rule: even a faint darkening toward the edges (a vignette, ambient occlusion, or a drop shadow implying a separate panel) will make the atlas look like a grid of distinct tiles instead of one continuous surface once cropped and repeated — which defeats the entire purpose of this atlas.

There must be:

* NO borders
* NO bevels
* NO frames
* NO outlines
* NO gaps
* NO padding
* NO edge shadows
* NO edge highlights
* NO vignette
* NO ambient occlusion darkening the edges or corners of a texture
* NO visible square boundaries
* NO perspective
* NO directional scene lighting
* NO text or labels

Use consistent, neutral, diffuse, shadowless top-down lighting, identical in brightness everywhere in the image.

The materials should touch directly with no separators, in the exact order listed above.

# PRIORITIES

1. Perfectly even brightness corner-to-corner — no vignette, no edge/corner darkening, no per-tile shadow
2. Seamless repetition
3. Strong **${theme}** identity (through colour/material only, never lighting)
4. Correct left-to-right, top-to-bottom order as listed above
5. Square 1:1 individual textures
6. Clearly distinguishable materials
7. Cohesive art direction`;
}

const PORTRAIT_CONTENT_GUIDELINES = `These are stylized token portraits for a fantasy tabletop role-playing game — illustrated game art, never photorealistic. Every portrait must be suitable for a general audience:

* Convey menace through silhouette, posture, expression, colour, lighting and costume — never through graphic injury
* NO blood, gore, open wounds, exposed organs, exposed bone or muscle, severed body parts, or mutilation — undead and monsters read as pale, withered, discoloured, ragged or unnatural instead
* NO violence being carried out — weapons may be held, never striking, and no victims
* NO nudity — every humanoid figure is clothed, armoured or covered
* If a description below includes anything graphic, depict a toned-down version of it that fits these rules`;

export interface CreaturePortraitEntry {
  name: string;
  appearance: string;
  isBoss?: boolean;
}

// Always exactly 16 slots (4x4) — entries beyond the caller's list are padded with a blank black
// filler cell so the grid/crop math stays fixed regardless of how many creatures a given batch
// actually has (see dungeon/creaturePortraits.ts, which never sends more than 16).
export function buildCreaturePortraitPrompt(entries: CreaturePortraitEntry[]): string {
  const real = entries.slice(0, 16);
  const lines = real.map((e, i) => {
    const bossNote = e.isBoss ? ' (boss — render largest/most imposing of the set)' : '';
    return `${i + 1}. **${e.name}**${bossNote} — ${e.appearance}`;
  });
  if (real.length < 16) {
    const from = real.length + 1;
    const rangeLabel = from === 16 ? '16' : `${from}-16`;
    lines.push(`${rangeLabel}. Blank magenta square (hex approximately #FF00FF, flat and solid, no gradient) — this portrait is just blank magenta, no art, no red background. The purpose of this portrait is to keep the crop grid of the others consistent.`);
  }

  return `Generate a **2D character portrait atlas** for a dungeon crawler's enemy tokens.

# OUTPUT

Create a single portrait atlas:

* **4 columns**
* **4 rows**
* **16 portraits**
* Every cell is an **exact 1:1 square: width equals height, precisely, no exceptions** — never a rectangle, never taller than wide or wider than tall
* Every cell is exactly the same size as every other cell
* Complete atlas aspect ratio: **1:1**
* Atlas size: **1024 × 1024** — an exact square, so 1024 ÷ 4 = 256 in both directions
* Individual cell size: **256 × 256**, exactly — equal width and height

# GRID LINES

Draw a thin, solid, flat black line, about 4% of one cell's width thick, running along every *interior* boundary between cells — both the vertical lines between columns and the horizontal lines between rows, forming a literal 4×4 grid of exact squares over the whole atlas. Center the line exactly on the boundary, half its thickness in each of the two cells it separates. Every cell enclosed by these lines must measure exactly 256 × 256 — identical width and height, on a perfectly even 4×4 spacing with no cell larger or smaller than another. This grid is a cropping guide and will be cut out afterward — it is not part of the final art.

Do **not** draw this line, or any line, along the four outer edges of the atlas (the very top, bottom, left, and right of the whole 1024×1024 image). There is a line between cell 1 and cell 2, but no line above cell 1, below cell 13, left of cell 1, or right of cell 4/8/12/16 — those four sides of the atlas are the plain background, uninterrupted, right up to the image's own edge. Only the 3 internal vertical lines and 3 internal horizontal lines exist.

Every portrait's artwork — its full extent on all sides, including hair, horns, raised weapons, or tall headwear — must stay entirely on its own side of these lines. Treat each grid line as a hard wall: no part of a portrait may touch, cross, or be drawn over it.

# BACKGROUND

Every single portrait must sit on the exact same **flat, solid, saturated red background** (hex approximately #E01414, no gradient, no texture, no vignette, no shadow falloff) — identical red value in all 16 cells, edge to edge, so each portrait can be cleanly key-cropped later.

# CREATURES (in order — left to right, top row, then each row down)

${lines.join('\n\n')}

# PORTRAIT REQUIREMENTS

Each portrait is a **bust/head-and-shoulders framing**, front-facing or three-quarter view, centered in its cell.

Every portrait, regardless of the creature's natural size or proportions, must be scaled down as needed so its full extent — including hair, horns, raised weapons, or tall headwear — fits entirely inside its own single square cell, centered, with a small margin on every side. Never enlarge a bust to the point where any part touches or crosses into a neighboring cell.

No environment, no scenery, no props beyond what's held/worn by the creature itself.

# CONTENT GUIDELINES

${PORTRAIT_CONTENT_GUIDELINES}

Consistent lighting direction and art style across all 16 — same rendering technique, same level of detail, same color saturation — so they read as one cohesive set, not 16 unrelated images.

There must be:

* NO frame, border, or line of any kind around the outer edge of the atlas — the grid lines exist ONLY between cells, never along the top, bottom, left, or right edge of the whole image
* NO text or labels
* NO numbering
* NO part of any portrait extending past its own cell's grid line into a neighboring cell — shrink the portrait to fit instead

# PRIORITIES

1. Every cell is an exact 1:1 square, all 16 the same size, laid out on an even 4×4 grid
2. The thin black grid line is present and unbroken on every cell boundary
3. Instantly readable creature silhouette/identity at small size
4. Every portrait fits entirely within its own grid-lined cell with margin on all sides — no overflow into neighboring cells
5. Exact same flat red background in every cell
6. Consistent art style and lighting across all 16 portraits
7. Correct left-to-right, top-to-bottom order as listed above`;
}

// 25 faces of one species and gender for NPC portraits (npcFaces.ts) — cut on the same thin-black-line grid as
// creature portraits (dungeon/gridCut.ts), on a real transparent background (API background:'transparent', same
// wording as the prop sprites: describing any backdrop overrides the flag) so the conversation portrait composes
// over the campaign's own colour and frame. withReference: a style image rides along (the images/edits call) and
// the prompt must keep the model from copying its subject.
// How each lineage's people look — the model knows Drow, not "Chthonic Tiefling". General lore, never a case.
// Dragonborn colours aren't listed: their look is their dragon's colour (see lineageLook).
const LINEAGE_LOOKS: Record<string, string> = {
  'Drow': 'skin from dark grey to obsidian or deep blue-black; white, silver or pale lilac hair; eyes pale red, lilac or silver',
  'High Elf': 'fair to bronzed skin; hair from silver-blond to black or copper; bright, often unusual eyes — gold, silver, violet or green',
  'Wood Elf': 'copper, tan or brown skin, often weathered by the outdoors; brown, black, auburn or copper hair; green, hazel or brown eyes',
  'Forest Gnome': 'earthy tan to brown skin; wild hair in browns, greens or leaf-flecked tangles; bright, curious eyes',
  'Rock Gnome': 'ruddy to tan skin; hair from white or grey to brown, often unruly; bright eyes; soot, spectacles or tinker\'s goggles are common',
  'Abyssal': 'skin in reds, purples or ashen grey; jagged or twisted horns; solid-coloured eyes; a wild, feral cast to the features',
  'Chthonic': 'skin in greys, deathly pallor or bruised purples; horns curling back; solid black or pale eyes; a gaunt, funereal cast',
  'Infernal': 'skin from red to deep crimson or charcoal; horns sweeping back like a ram\'s; solid gold, red or black eyes; a proud, regal cast',
};
/** Peoples who grow no facial hair at all (D&D lore), every lineage included. Their prompt describes smooth faces and
 * never names what's absent — "no beard" put beards in (confirmed live on drow), as "no checkerboard" did checkers. */
const BEARDLESS_SPECIES = ['Elf', 'Goliath'];
/** Facial hair per people and gender (D&D lore). Absent: men vary from none to full, women none. */
const FACIAL_HAIR: Record<string, Partial<Record<'Male' | 'Female', string>>> = {
  Dwarf: {
    Male: 'nearly all bearded — from short and trimmed to long, braided or ringed; only one or two clean-shaven',
    Female: 'some with a small, neat beard or soft sideburns, the rest without',
  },
};
const facialHair = (species: string, gender: 'Male' | 'Female') => BEARDLESS_SPECIES.includes(species)
  ? undefined
  : FACIAL_HAIR[species]?.[gender] ?? (gender === 'Male' ? 'facial hair from none to full' : undefined);

const lineageLook = (species: string, subspecies: string) => species === 'Dragonborn'
  ? `scales of ${subspecies.toLowerCase()} — the ${subspecies} dragon's colour — across the whole head; no hair; horns, frills, crests and snout shape vary`
  : LINEAGE_LOOKS[subspecies];

export function buildNpcFacePrompt(species: string, gender: 'Male' | 'Female', subspecies: string | undefined, withReference: boolean): string {
  const kind = !subspecies ? species : species === 'Dragonborn' ? `${subspecies} Dragonborn` : subspecies.includes(species) ? subspecies : `${subspecies} ${species}`;
  const person = `${gender === 'Male' ? 'male' : 'female'} ${kind}`;
  const look = subspecies && lineageLook(species, subspecies);
  const scaled = species === 'Dragonborn';
  const smooth = BEARDLESS_SPECIES.includes(species);
  return `Generate a **2D character sprite atlas** of 25 different ${person} non-player characters for a fantasy tabletop role-playing game.
${withReference ? `
# STYLE REFERENCE

The attached image is a style reference ONLY. Match its art style — its painting technique, line work, rendering, colour palette and level of detail. Do NOT copy its subject, pose, framing, costume, gear or species: every figure below is a new ${person}, framed as described.
` : ''}
# OUTPUT

* **5 columns**, **5 rows**, **25 figures**
* Every cell is an **exact 1:1 square**, every cell the same size as every other
* Complete atlas: **1024 × 1024**, aspect ratio **1:1**

# GRID LINES

Draw a thin, solid, flat **magenta** line (pure #FF00FF, fully opaque), about 4% of one cell's width thick, along every *interior* boundary between cells — the 4 vertical lines between columns and the 4 horizontal lines between rows — forming a literal 5×5 grid of exact, equal squares. This grid is a cropping guide and will be cut out afterward.

Do **not** draw any line along the four outer edges of the atlas — those sides are plain background right up to the image's edge.

Every figure — hair, ears, horns, headwear included — stays entirely inside its own cell. Treat each grid line as a hard wall: shrink a figure rather than let it touch or cross a line.

# ART STYLE

Classic fantasy tabletop role-playing game illustration: hand-painted digital art in the style of official rulebook character art — confident line work, painterly rendering, warm natural light from the upper left, rich but grounded colour. Never photorealistic, never anime, never cartoonish.

# BACKGROUND

The whole atlas has a **fully transparent background** — every pixel not covered by a figure or a grid line is transparent (alpha 0). Do not paint any backdrop, color, texture, gradient or vignette behind the figures, and no scenery, props or frames.

# FIGURES

Each cell holds one **cut-out head-and-shoulders figure** of a ${person} — just the person, isolated on nothing, like a game sprite. Front-facing or three-quarter view, centred, at the same scale as every other figure, with an empty margin on all four sides. The figure ends at the upper chest with a **straight, horizontal cut**, just above the bottom margin — never rounded off, faded out or shaped into an oval, circle or cameo. Each wears simple clothing typical of an ordinary fantasy townsperson, traveller or adventurer, varied from figure to figure.

Every one of the 25 must be unmistakably a ${person}, and no two may look alike.${look ? ` Every one shares the ${kind} look: ${look}.` : ''}${smooth ? ` Every face has a **smooth, bare chin, jaw and upper lip**, young or old — the natural ${species} face.` : ''} Vary them widely across the set:

${scaled
    ? '* **Horns, frills and crests** — size, shape and number'
    : `* **Hair** — length, texture, style, colour${look ? ' (within that look)' : ''}; some with none at all${facialHair(species, gender) ? `; ${facialHair(species, gender)}` : ''}`}
* **${scaled ? 'Scales' : 'Skin'}** — ${look ? 'shade within that look' : `tone across the full natural range for a ${species}`}, and texture from smooth to weathered, scarred${scaled ? ' or chipped' : ', freckled or lined'}
* **Age** — from young adult to elderly, **in order across the grid** (see AGE ORDER)
* **Face shape** — narrow, broad, round, angular, long, square
* **Build** — from gaunt to heavyset, with the face's fullness to match
* **Eyes** — shape, set, size and colour
* **Nose and lips** — shape and size
* **Attractiveness** — from plain or rough-looking to striking, as in any real crowd
* **Expression** — calm, wary, cheerful, stern, tired, curious

# AGE ORDER

Arrange the figures strictly by age in reading order — left to right, then top row to bottom row. The **top-left** figure is the youngest, each figure is the same age as or older than the one before it, and the **bottom-right** figure is the oldest. Spread the ages evenly: the top row are young adults, the middle row middle-aged, the bottom row elderly. Every other trait varies freely, whatever the age.

${PORTRAIT_CONTENT_GUIDELINES}

Same art style, lighting and scale across all 25 so they read as one cohesive set.

There must be:

* NO frame or line around the outer edge of the atlas
* NO text, labels or numbering
* NO figure extending past its own cell's grid line

# PRIORITIES

1. Every cell is an exact 1:1 square, all 25 the same size, on an even 5×5 grid
2. The thin magenta grid line is present, solid and unbroken on every interior cell boundary
3. Every figure is clearly a ${person}, and all 25 are visibly different people${smooth ? ', every one with a smooth, bare chin, jaw and upper lip' : ''}
4. Every figure fits inside its own cell with margin on all sides
5. Fully transparent background in every cell, same art style and lighting
6. Ages ascend in reading order, youngest top-left to oldest bottom-right`;
}

export interface PropSpriteEntry {
  name: string;
  description: string;
  /** Footprint in grid cells, [x, y]. Present on the real generation path (authored per prop type by
   * the dressing call); absent on the admin prompt-test flow, which has only names. Used only to
   * tell the model which way round the object is — the map applies the actual size itself. */
  sizeXY?: [number, number];
}

// The shape clause for one entry. The map fits each sprite's VISIBLE CONTENT inside its sizeXY
// footprint at the content's own aspect ratio, never stretching it (client canvas/spriteBounds.ts).
// So the drawn shape is the rendered shape: an object drawn squarer than its footprint just fills
// less of it. Asking for the footprint's shape is what makes it fill the footprint. Stated in grid
// cells rather than as a precise ratio — a 20:1 request came back ~3:1, models pull toward square.
function shapeClause(entry: PropSpriteEntry): string {
  if (!entry.sizeXY) return '';
  const [x, y] = entry.sizeXY;
  const shape = x === y ? 'roughly square' : x > y ? 'wider than it is deep' : 'longer than it is wide';
  return ` It is ${shape} — ${x} by ${y} on the map grid — so draw it at that shape, as large as fits in its cell: a 1 by 3 object is long and narrow, a 2 by 2 is square.`;
}

// Always exactly 36 slots (6x6) — the grid the prop atlas pipeline uses (see dungeon/props.ts),
// padded with a blank filler cell so crop math stays fixed regardless of batch size, same pattern
// as buildCreaturePortraitPrompt. Real transparent background (API background:'transparent'), no chroma key —
// (gpt-image-2 rejects the provider's `background: 'transparent'` param).
export function buildPropSpritePrompt(entries: PropSpriteEntry[], atlasSize: number): string {
  const real = entries.slice(0, 36);
  const lines = real.map((e, i) => `${i + 1}. **${e.name}** — ${e.description}${shapeClause(e)}`);
  if (real.length < 36) {
    const from = real.length + 1;
    const rangeLabel = from === 36 ? '36' : `${from}-36`;
    lines.push(`${rangeLabel}. Blank empty square — fully transparent, nothing drawn in it. The purpose of this sprite is to keep the crop grid of the others consistent.`);
  }
  const tileSize = Math.round(atlasSize / 6);

  const backgroundSection = `# BACKGROUND

The whole atlas has a **fully transparent background** — every pixel not covered by a sprite or a grid line is transparent (alpha 0). Do not paint any backdrop, color, texture, gradient or vignette behind the sprites.`;

  return `Generate a **2D object/prop sprite atlas** for a dungeon crawler's map furniture and decor.

# OUTPUT

Create a single sprite atlas:

* **6 columns**
* **6 rows**
* **36 sprites**
* Every cell is an **exact 1:1 square: width equals height, precisely, no exceptions** — never a rectangle, never taller than wide or wider than tall
* Every cell is exactly the same size as every other cell
* Complete atlas aspect ratio: **1:1**
* Atlas size: **${atlasSize} × ${atlasSize}** — an exact square, so ${atlasSize} ÷ 6 = ${tileSize} in both directions
* Individual cell size: **${tileSize} × ${tileSize}**, exactly — equal width and height

# GRID LINES

Draw a thin, solid, flat black line, about 4% of one cell's width thick, running along every *interior* boundary between cells — both the vertical lines between columns and the horizontal lines between rows, forming a literal 6×6 grid of exact squares over the whole atlas. Center the line exactly on the boundary, half its thickness in each of the two cells it separates. Every cell enclosed by these lines must measure exactly ${tileSize} × ${tileSize} — identical width and height, on a perfectly even 6×6 spacing with no cell larger or smaller than another. This grid is a cropping guide and will be cut out afterward — it is not part of the final art.

Do **not** draw this line, or any line, along the four outer edges of the atlas (the very top, bottom, left, and right of the whole 2048×2048 image). There is a line between cell 1 and cell 2, but no line above cell 1, below cell 36, left of cell 1, or right of cell 6/12/18/24/30/36 — those four sides of the atlas are the plain background, uninterrupted, right up to the image's own edge. Only the 5 internal vertical lines and 5 internal horizontal lines exist.

Every object's artwork — its full extent on all four sides, including tall or thin parts — must stay entirely on its own side of these lines. Treat each grid line as a hard wall: no part of an object may touch, cross, or be drawn over it.

${backgroundSection}

# PROPS (in order — left to right, top row, then each row down)

${lines.join('\n\n')}

# SPRITE REQUIREMENTS

Each sprite is the **complete object seen from DIRECTLY OVERHEAD** — a true orthographic top-down view, camera pointing straight down at the floor from the ceiling, exactly like a battle-map or dungeon-crawler asset. This is the single most important requirement in this prompt.

That means:

* You see the object's **top surface only**. The seat of a chair, the tabletop of a table, the mattress of a bed, the lid of a crate.
* **No side or front faces are visible at all.** No table legs seen from the side, no chair back facing the viewer, no visible front of a cabinet. If a vertical face is visible, the angle is wrong.
* **No perspective and no vanishing point** — parallel edges stay parallel. A rectangular table is drawn as a true rectangle, not a trapezoid.
* This is NOT a three-quarter view, NOT an isometric view, and NOT the angle a miniature is seen from across a table. Those all show the object's front. This shows its top.

Height is conveyed only by a soft shadow and by the shading of the top surface, never by tilting the object toward the viewer.

**TALL objects are the ones most often drawn wrong — check every one of them.** Anything taller than it is wide — a cabinet, a wardrobe, a refrigerator or cooler, a shelving unit, a vending machine, a pump, a boiler, a statue, a bookcase — tempts a front view, because its front is its most recognisable face. Do not draw its front. From the ceiling you see only its **roof**: a flat or slightly domed top panel, usually a simple rectangle, with the object's footprint visible as a thin rim of shadow around it. A shelving unit seen from above is a long narrow rectangle with the tops of whatever sits on its highest shelf; it is NOT rows of shelves stacked one above another. A cooler seen from above is its flat lid, not its glass door. If you can see a door, a screen, a shelf face or a control panel head-on, that sprite is wrong — redraw it from the ceiling.

# ORIENTATION — every object faces the same way

${PROP_ART_ORIENTATION}

This is not a stylistic preference. The map rotates these sprites to stand them against walls and face them at each other, and it can only do that if it knows which way each one started. An object drawn at some other angle is rotated to the wrong one.

Every object must fit entirely inside its own single square cell, centered, with a small margin on every side. Draw it at the SHAPE given with it, as large as that shape allows in the cell — a long narrow object runs nearly the full height of its cell and only part of its width. Do not draw an object small to show that it is small; the map sizes every sprite to its own footprint.

No environment, no floor texture, no other objects, no characters — just the one named object per cell.

Consistent lighting direction and art style across all 36 — same rendering technique, same level of detail, same color saturation, light coming from the same direction in every cell — so they read as one cohesive set, not 36 unrelated images.

There must be:

* NO frame, border, or line of any kind around the outer edge of the atlas — the grid lines exist ONLY between cells, never along the top, bottom, left, or right edge of the whole image
* NO text or labels
* NO numbering
* NO shadow of any kind — not even a small contact shadow. A shadow leaves a semi-transparent halo around the object when it is cut out. The object must sit directly on the transparent background with nothing under it
* NO part of any object extending past its own cell's grid line into a neighboring cell — shrink the object to fit instead

# PRIORITIES

1. True overhead view in every cell — top surfaces only, no visible side or front faces, no perspective
2. Every cell is an exact 1:1 square, all 36 the same size, laid out on an even 6×6 grid
3. The thin black grid line is present and unbroken on every cell boundary
4. Each object drawn at the proportions stated with it, so relative sizes read truthfully
5. Instantly readable object silhouette/identity at small size
6. Every object fits entirely within its own grid-lined cell with margin on all sides — no overflow into neighboring cells
7. Fully transparent background in every cell
8. Consistent art style and lighting across all 36 sprites
9. Correct left-to-right, top-to-bottom order as listed above`;
}

// Icon atlas, modeled on buildDynamicTilesetPrompt's fixed-math grid (no chroma-key/grid-line
// detection needed — icons are opaque frames, cropped by computeGridRects same as tileset
// materials). frameDescription comes from a vision pass over the app's actual default icon frame
// (see dungeon/icons.ts's describeDefaultFrame) so every cell reuses that real styling rather than
// the model guessing at a "frame" from scratch.
export interface IconEntry { name: string; description: string }

export function buildIconAtlasPrompt(items: IconEntry[], frameDescription: string, cellSize: number): string {
  const real = items.slice(0, 16);
  const lines = real.map((it, i) => `${i + 1}. **${it.name}** — ${it.description}`);
  if (real.length < 16) {
    const from = real.length + 1;
    const rangeLabel = from === 16 ? '16' : `${from}-16`;
    lines.push(`${rangeLabel}. Blank — the empty frame on its own, no item inside it. Keeps the crop grid of the others consistent.`);
  }

  const labels = real.map(it => it.name);
  while (labels.length < 16) labels.push('(blank frame, no item)');
  const gridRows: string[] = [];
  for (let r = 0; r < 4; r++) gridRows.push(`Row ${r + 1}: ${labels.slice(r * 4, r * 4 + 4).join(' | ')}`);

  return `Generate a **2D game-icon atlas** for a tabletop RPG inventory UI.

# FRAME STYLE (reuse identically in every one of the 16 cells)

${frameDescription}

Every cell must use this exact same frame — same border, same background, same bevel/ornament, same colour treatment — with only the item drawn inside it changing. The frame itself must look pixel-for-pixel consistent, cell to cell, like a UI kit's icon slots.

# OUTPUT

Create a single icon atlas:

* **4 columns**
* **4 rows**
* **16 icons**
* Each icon is an **exact 1:1 square: width equals height, precisely, no exceptions**
* Every icon occupies exactly the same amount of space
* Complete atlas aspect ratio: **1:1**
* Target atlas size: **${cellSize * 4} × ${cellSize * 4}**
* Target icon size: **${cellSize} × ${cellSize}**, exactly

No gaps or padding between icons.

# GRID LAYOUT (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST contain exactly the item named at that position. Do not reorder, shift, merge, or drop any cell.

${gridRows.join('\n')}

# ITEMS (detail for each — numbers match left-to-right, top-row-down reading order of the grid above)

${lines.join('\n\n')}

# ICON REQUIREMENTS

Each item sits centered inside its own copy of the frame described above, drawn at a scale that reads clearly even shrunk down to a small UI icon.

Consistent lighting, rendering style, and level of detail across all 16 — one cohesive icon set, not 16 unrelated images.

There must be:

* NO text or labels anywhere in the atlas
* NO numbering
* NO gaps, seams, or misalignment between cells
* NO part of any item extending past its own cell into a neighboring cell

# PRIORITIES

1. Every cell uses the exact same frame styling, identically
2. Every cell is an exact 1:1 square, all 16 the same size, laid out on an even 4×4 grid
3. Instantly readable item silhouette/identity at small size
4. Every item fits entirely within its own cell, centered, matching the described frame`;
}

export interface StoryboardSubject {
  name: string;
  species?: string;
  class?: string;
  backstory?: string;
  gender?: string;
  appearance?: string;
}

// A matched visual/narration pair for one storyboard panel — produced together by
// buildStoryboardBeatsPrompt so the image atlas and the voiceover are guaranteed to agree on what
// each panel actually shows, instead of the image call and a separate caption call each condensing
// the same raw backstory independently and landing on different, sometimes redundant, beats.
export interface StoryboardBeat {
  visual: string;
  narration: string;
}

// Shared by the character and scenario beats prompts. Earlier versions banned ornamental language
// outright and read as "sharp and short" — this deliberately allows some purple prose, with
// first-hearing clarity as the hard limit.
const STORYBOARD_NARRATION_STYLE = `Narration style — this is a story being told aloud, not a summary and not a report. Let the language breathe: sensory detail, atmosphere, a touch of the poetic where it earns its place (the smell of smoke, the weight of a silence, how the light fell). A little purple is welcome — but clarity comes first: a listener hearing each line once must follow exactly what happened. No stacked metaphors, no obscure words, no sentence that has to be read twice. Vary sentence length; let a short line land hard after a longer one. Each line should leave the viewer wanting the next — end on something unresolved: a question, a threat, a door not yet opened. The final line lands right on the edge of the adventure beginning.`;

// Single condensation pass — read once, split once. Runs BEFORE buildStoryboardPrompt; its
// "visual" fields become that prompt's per-panel breakdown, and its "narration" fields become the
// slide captions directly, with no second independent read of the backstory. Fixes two problems
// confirmed live: redundant slides (two panels that were really the same beat) and captions that
// described something other than what the image actually showed — both symptoms of the old
// image-call and caption-call each choosing beats on their own.
export function buildStoryboardBeatsPrompt(character: StoryboardSubject, count: number): string {
  const roleLine = [character.species, character.class].filter(Boolean).join(' ');
  return `You are breaking a tabletop RPG character's backstory into exactly ${count} key moments for a cold-open cutscene storyboard (Resident Evil 2/3 style) — a sequence of panels with a first-person voiceover.

CHARACTER: ${character.name}${roleLine ? `, a ${roleLine}` : ''}${looksLines(character)}

BACKSTORY:
${(character.backstory ?? '').slice(0, 2400)}

Identify the ${count} MOST IMPORTANT, VISUALLY DISTINCT moments in this backstory, in chronological order — the turning points that actually matter, not incidental detail.

Each moment must:
* Depict a clearly different scene, action, location, or turning point than every other moment — never split one real beat into two, and never promote a minor detail to its own moment when it isn't essential to the arc
* Together cover the full arc: start near the character's origin/ordinary world and end on the moment their story arrives at the present, right before the game begins
* Be something that can be drawn as ONE concrete scene — a specific action, place, and moment, not an abstract feeling or a summary of a whole stretch of time

For each moment, produce a matched pair:
* "visual": a concrete scene description for an image generator — subject, action, setting, mood, 1-2 sentences, no dialogue, no text-in-image
* "narration": a first-person voiceover line spoken by ${character.name}, telling the story of EXACTLY what's shown in that same "visual" — never narrating something the image doesn't depict. 2-4 sentences.

${STORYBOARD_NARRATION_STYLE}

Respond with ONLY a JSON array of exactly ${count} objects, no other text:
[{ "visual": "...", "narration": "..." }, ...]`;
}

export function buildStoryboardPrompt(
  character: StoryboardSubject,
  appearanceDescription: string,
  beats: string[], // one "visual" description per panel, already condensed — see buildStoryboardBeatsPrompt
  hasReference: boolean, // portrait attached as a reference image (an /images/edits call, providers/imageChain.ts)
  cols: number,
  rows: number,
  atlasW: number,
  atlasH: number,
  tileW: number,
  tileH: number,
): string {
  const count = cols * rows;
  const roleLine = [character.species, character.class].filter(Boolean).join(' ');
  // Literal per-position table, not just a numbered list — same fix buildDynamicTilesetPrompt uses
  // for materials: a numbered list reads as loose ordering to the model, a table reads as fixed
  // grid position.
  const panelTable = beats.map((b, i) => `Panel ${i + 1}: ${b}`).join('\n');
  // With a reference, the portrait's own style wins — a hardcoded "dark painterly" style here used to
  // override it, so panels never matched the avatar the player actually picked.
  const style = hasReference
    ? `Match the attached reference portrait's art style exactly — same medium, linework, rendering technique, palette, and level of detail — in all ${count} panels. The character must be unmistakably the person in the reference portrait: same face, hair, skin, build, and signature clothing. Keep the mood cinematic with dramatic lighting, but never change the art style to get there.`
    : `Dark, painterly, moody illustration — heavy shadow, restrained desaturated palette, dramatic single-source lighting. Same rendering technique, same level of detail, same color grade across all ${count} panels, so they read as one cohesive sequence rather than unrelated images.`;
  return `Create a **cinematic opening storyboard** for a tabletop RPG character, in the style of a cold-open cutscene — a grid of cinematic panels that tell the character's backstory up to the start of the game.${hasReference ? ' The attached image is the character\'s portrait: use it as the reference for both their appearance and the art style.' : ''}

# CHARACTER

Name: ${character.name}${roleLine ? `\n${roleLine}` : ''}${character.gender ? `\nGender: ${character.gender}` : ''}
Appearance: ${appearanceDescription}

# PANELS (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST depict exactly the moment described at that position, and nothing else. Do not reorder, merge, split, or drop any panel; do not add a moment that isn't listed.

${panelTable}

# OUTPUT

Create a single storyboard atlas:

* **${cols} columns, ${rows} rows** (${count} panels total, read left-to-right then top-to-bottom, in the order listed above)
* Every cell is exactly the same size as every other cell
* Complete atlas size: **${atlasW} × ${atlasH}** pixels, exactly — this is the actual canvas you are rendering, not a suggestion
* Individual cell size: **${tileW} × ${tileH}** pixels, exactly — ${atlasW} ÷ ${cols} = ${tileW}, ${atlasH} ÷ ${rows} = ${tileH}
* Each panel is a self-contained cinematic scene depicting exactly its own listed moment, composed to fill its own ${tileW}×${tileH} cell — never composed as if the cell were square or a different shape than stated
* The character (matching the appearance described above) should appear consistently across every panel they're present in — same face, hair, build, clothing style

# STYLE

${style}

# RULES

* NO text, lettering, numbers, or captions anywhere in the image — the story is told entirely through the imagery, captions are added separately afterward
* NO frame or border around the outer edge of the atlas
* A thin dark divider line between panels is fine but not required
* Every panel fits entirely within its own ${tileW}×${tileH} cell — nothing overflows into a neighboring panel, nothing composed for a different aspect ratio than the cell actually is
* Panels progress in a clear visual chronology from the character's past toward the present moment the game begins`;
}

// Dungeon-crawl worlds only — the opening cold-open cutscene for the SCENARIO itself, not any one
// character (the party doesn't exist yet when this generates). Same COLS/ROWS/atlas math and same
// beats-then-image two-pass pipeline as the character pair above (see runScenarioStoryboardPipeline
// in dungeon/storyboard.ts) — deliberately mirrored, just without a character to describe or keep
// consistent, and with an explicit ban on drawing anyone meant to represent the party.
export interface ScenarioStoryboardSubject {
  title: string;
  synopsis: string;
}

export function buildScenarioStoryboardBeatsPrompt(subject: ScenarioStoryboardSubject, count: number): string {
  return `You are breaking a tabletop RPG dungeon-crawl scenario into exactly ${count} key moments for a cold-open cutscene storyboard (Resident Evil 2/3 style) — a sequence of panels with a second-person voiceover.

SCENARIO: ${subject.title}

SYNOPSIS:
${subject.synopsis.slice(0, 2400)}

Identify the ${count} MOST IMPORTANT, VISUALLY DISTINCT moments this synopsis implies, in chronological order — the turning points that lead up to the party arriving at the dungeon's threshold, right before the game begins.

Each moment must:
* Depict a clearly different scene, action, or turning point than every other moment — never split one real beat into two
* Together cover the arc implied by the synopsis, ending on the moment of arrival at the dungeon
* Be something that can be drawn as ONE concrete scene — a specific action, place, and moment, not an abstract feeling
* NEVER depict a figure meant to represent the party or any player character — no protagonist, no silhouette standing in for "you". Show environment, threats/monsters, objects, wreckage, POV-style framing (hands, a door, a weapon) instead. The party is never on screen.

For each moment, produce a matched pair:
* "visual": a concrete scene description for an image generator — subject, action, setting, mood, 1-2 sentences, no dialogue, no text-in-image, no protagonist figure
* "narration": a second-person voiceover line describing EXACTLY what's shown in that same "visual" — "you" and "your", present or immediate-past tense, never narrating something the image doesn't depict. 2-4 sentences.

${STORYBOARD_NARRATION_STYLE}

Respond with ONLY a JSON array of exactly ${count} objects, no other text:
[{ "visual": "...", "narration": "..." }, ...]`;
}

// The atlas's grid and pixel sizes, shared by the scenario and world storyboard image prompts.
function atlasSpec(cols: number, rows: number, atlasW: number, atlasH: number, tileW: number, tileH: number): string {
  const count = cols * rows;
  return `# OUTPUT

Create a single storyboard atlas:

* **${cols} columns, ${rows} rows** (${count} panels total, read left-to-right then top-to-bottom, in the order listed above)
* Every cell is exactly the same size as every other cell
* Complete atlas size: **${atlasW} × ${atlasH}** pixels, exactly — this is the actual canvas you are rendering, not a suggestion
* Individual cell size: **${tileW} × ${tileH}** pixels, exactly — ${atlasW} ÷ ${cols} = ${tileW}, ${atlasH} ÷ ${rows} = ${tileH}
* Each panel is a self-contained cinematic scene depicting exactly its own listed moment, composed to fill its own ${tileW}×${tileH} cell — never composed as if the cell were square or a different shape than stated`;
}

export function buildScenarioStoryboardPrompt(
  subject: ScenarioStoryboardSubject,
  beats: string[], // one "visual" description per panel, already condensed — see buildScenarioStoryboardBeatsPrompt
  cols: number,
  rows: number,
  atlasW: number,
  atlasH: number,
  tileW: number,
  tileH: number,
): string {
  const count = cols * rows;
  const panelTable = beats.map((b, i) => `Panel ${i + 1}: ${b}`).join('\n');
  return `Create a **cinematic opening storyboard** for a tabletop RPG dungeon-crawl scenario, in the style of a survival-horror game's cold-open cutscene (like Resident Evil 2/3's title sequence) — a grid of moody, painterly panels that tell the lead-up to the party's arrival.

# SCENARIO

Title: ${subject.title}

# PANELS (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST depict exactly the moment described at that position, and nothing else. Do not reorder, merge, split, or drop any panel; do not add a moment that isn't listed.

${panelTable}

${atlasSpec(cols, rows, atlasW, atlasH, tileW, tileH)}

# RULE — NO PROTAGONIST

No panel may depict a figure meant to represent the party or a player character — not a silhouette, not a faceless shape, nothing standing in for "you". The party's appearance isn't decided yet. Show environment, threats/monsters, objects, wreckage, and POV-style framing (a hand on a door, a weapon held up) instead — every panel is something the party could be seeing or the aftermath of something that happened to them, never a picture of them.

# STYLE

Dark, painterly, moody illustration — heavy shadow, restrained desaturated palette, dramatic single-source lighting. Same rendering technique, same level of detail, same color grade across all ${count} panels, so they read as one cohesive sequence rather than unrelated images.

# RULES

* NO text, lettering, numbers, or captions anywhere in the image — the story is told entirely through the imagery, captions are added separately afterward
* NO frame or border around the outer edge of the atlas
* A thin dark divider line between panels is fine but not required
* Every panel fits entirely within its own ${tileW}×${tileH} cell — nothing overflows into a neighboring panel, nothing composed for a different aspect ratio than the cell actually is
* Panels progress in a clear visual chronology, ending on the moment of arrival at the dungeon`;
}

// World campaigns only — the opening tour of the WORLD itself, played before the heroes' own
// storyboards. Same two-pass pipeline and atlas math as the scenario pair above, but it shows the
// setting (its lands, powers, trouble) rather than one dungeon's lead-up, and keeps the party off
// screen for the same reason: no character exists yet when it generates.
export interface WorldStoryboardSubject extends ScenarioStoryboardSubject {
  genre?: CampaignGenre;
}

const genreLine = (genre?: CampaignGenre) => genre ? `Setting: ${genre.setting}; tone: ${genre.tone}.` : '';

export function buildWorldStoryboardBeatsPrompt(subject: WorldStoryboardSubject, count: number): string {
  return `You are turning a tabletop RPG campaign world into exactly ${count} panels for its opening storyboard — a slow cinematic tour of the world, told by a narrator, before the heroes are introduced.

WORLD: ${subject.title}
${genreLine(subject.genre)}

WHAT WE KNOW OF IT:
${subject.synopsis.slice(0, 3000)}

Choose the ${count} panels that best introduce this world to someone who has never seen it, in this order: the world at large and what makes it distinct; its lands and the peoples or powers that hold them; the trouble stirring right now; and finally the place where the story begins.

Each panel must:
* Show a clearly different place, people or force than every other panel
* Be something that can be drawn as ONE concrete scene — a specific place and moment, not an abstract feeling
* Use only what the material above says or plainly implies — never invent names, places or events it doesn't give
* NEVER depict a figure meant to represent the party or any player character — the heroes are introduced afterwards

For each panel, produce a matched pair:
* "visual": a concrete scene description for an image generator — subject, setting, light, mood, 1-2 sentences, no dialogue, no text-in-image
* "narration": a narrator's line describing EXACTLY what's shown in that same "visual" — third person, present tense, never narrating something the image doesn't depict. 2-4 sentences.

${STORYBOARD_NARRATION_STYLE}

Respond with ONLY a JSON array of exactly ${count} objects, no other text:
[{ "visual": "...", "narration": "..." }, ...]`;
}

export function buildWorldStoryboardPrompt(
  subject: WorldStoryboardSubject,
  beats: string[], // one "visual" description per panel, already condensed — see buildWorldStoryboardBeatsPrompt
  cols: number,
  rows: number,
  atlasW: number,
  atlasH: number,
  tileW: number,
  tileH: number,
): string {
  const count = cols * rows;
  const panelTable = beats.map((b, i) => `Panel ${i + 1}: ${b}`).join('\n');
  return `Create a **cinematic opening storyboard** for a tabletop RPG campaign — a grid of painterly panels that tour its world before the story begins.

# WORLD

Name: ${subject.title}
${genreLine(subject.genre)}

# PANELS (exact position — this is a literal map of the atlas, not a loose ordering)

Each cell below MUST depict exactly the scene described at that position, and nothing else. Do not reorder, merge, split, or drop any panel; do not add a scene that isn't listed.

${panelTable}

${atlasSpec(cols, rows, atlasW, atlasH, tileW, tileH)}

# RULE — NO PROTAGONIST

No panel may depict a figure meant to represent the party or a player character. Crowds, rulers, creatures and passers-by who belong to the world are fine.

# STYLE

Epic, painterly illustration — wide establishing shots, dramatic light and depth, a palette that fits the world's tone. Same rendering technique, same level of detail, same color grade across all ${count} panels, so they read as one cohesive sequence rather than unrelated images.

# RULES

* NO text, lettering, numbers, map labels, or captions anywhere in the image — captions are added separately afterward
* NO frame or border around the outer edge of the atlas
* A thin dark divider line between panels is fine but not required
* Every panel fits entirely within its own ${tileW}×${tileH} cell — nothing overflows into a neighboring panel, nothing composed for a different aspect ratio than the cell actually is`;
}
