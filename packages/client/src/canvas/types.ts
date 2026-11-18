import type { SenseKind } from 'shared';

export type { SpellArea } from 'shared';

/** Per-sense-kind cell coverage for the local player's own token — one Set per granted sense, "gx,gy" keyed. Built by useVision, consumed by lighting.ts's per-cell/per-token policy. */
export type SenseCells = Partial<Record<SenseKind, Set<string>>>;

/** One torch/point-light's own wall-blocked cell coverage — kept per-source (not just merged into litCells) so the ground-lighting vignette can feather each source's own radius individually. Built by useVision. */
export interface LightSourceCells {
  gx: number;
  gy: number;
  radiusCells: number;
  cells: Set<string>;
}

/**
 * How a token should be visually dimmed — structured data instead of a CSS `filter` string. Both
 * `ctx.filter` and `ctx.shadowBlur` are known to knock a 2D canvas off its GPU-accelerated path in
 * Chromium (the whole context, not just the filtered call), so drawToken() applies these itself
 * via clip + globalCompositeOperation('saturation')/globalAlpha instead of ever setting ctx.filter.
 * `grayscale` and `brightness` combine for darkvision (monochrome and dim, see tokenLightFilter).
 */
export interface TokenDim {
  grayscale?: boolean;
  /** Recolors the sprite to a red hue via composite 'hue' (keeps luminosity/saturation) — marks a dead creature without flattening it to gray. Mutually exclusive with grayscale. */
  redHue?: boolean;
  /** 0..1, same meaning as CSS brightness()'s fraction — 1 = no change. */
  brightness?: number;
  /** 0..1 alpha applied to the whole token (sprite + ring), same meaning as CSS opacity(). */
  opacity?: number;
}

export interface FloatEffect { id: number; gx: number; gy: number; text: string; isHit: boolean; isHeal?: boolean; isCrit?: boolean; startTime: number }
export interface FlashEffect { tokenKey: string; startTime: number }

/**
 * A single-token visual effect (aura or impact). 'aura' loops indefinitely — armed on a token
 * (Searing/Thunderous Smite waiting for its weapon hit) and cleared explicitly by
 * 'vtt:combat:effect:aura:end', never by elapsed time. 'impact' is a one-shot burst that expires
 * after IMPACT_DUR.
 */
export type TokenSpecialEffect =
  | { kind: 'aura'; tokenKey: string; color: string; style?: 'fire' | undefined; startTime: number }
  | { kind: 'impact'; tokenKey: string; color: string; style?: 'fire' | 'heal' | undefined; startTime: number };

/** A landed grapple: the grappler reaches in then pulls the held token toward it over GRAPPLE_DUR, and both hold that pose while the target stays Grappled. */
export interface GrappleEffect {
  grapplerKey: string; heldKey: string; startTime: number;
  /** The held creature has shown Grappled — only then can its loss mean a release (not a condition still on its way). */
  gripped?: boolean;
  /** Date.now ms the grapple broke — the pose eases back to 0 over GRAPPLE_DUR from here, then the entry is dropped. */
  releasedAt?: number;
}

/** A one-shot two-endpoint effect for a weapon attack's swing — expires after SWING_DUR. Kind is the weapon's damage type, not its range. */
export interface SwingEffect { kind: 'slashing' | 'bludgeoning' | 'piercing'; fromKey: string; toKey: string; startTime: number; /** A melee attack — the attacker's token lunges at the target and back. */ melee?: boolean }
