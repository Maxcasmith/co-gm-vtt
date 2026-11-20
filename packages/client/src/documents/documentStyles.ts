// How a readable item's page looks, by ItemDocument.style. A new style is one entry here and one
// `.doc-page--<name>` block in styles/documents.css — nothing else changes.
const DOCUMENT_STYLES = {
  parchment: "doc-page--parchment",
  /** A notice off a missive board (missives/MissiveBoardOverlay.tsx): textured paper, pinned. */
  missive: "doc-page--missive",
} as const;

type DocumentStyle = keyof typeof DOCUMENT_STYLES;

/** The page class for a style; unknown or unset reads as parchment. */
export const documentStyleClass = (style?: string): string =>
  DOCUMENT_STYLES[style as DocumentStyle] ?? DOCUMENT_STYLES.parchment;
