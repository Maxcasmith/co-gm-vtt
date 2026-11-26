// Loading-screen content, edited in admin (api/loadingScreens.ts). `combat` shows while an encounter is being
// built, `dungeon` while a map is generating; both share the images.

export const LOADING_TIP_KINDS = ['combat', 'dungeon'] as const;
export type LoadingTipKind = (typeof LOADING_TIP_KINDS)[number];

export interface LoadingScreens {
  tips: Record<LoadingTipKind, string[]>;
  /** Stored file names, served from /api/loading/images/:file. */
  images: string[];
}
