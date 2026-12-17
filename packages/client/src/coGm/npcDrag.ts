import type { DragEvent } from 'react';

/** A person dragged out of the Folders window carries their slug under this type as well: what's being dragged can't be
 * read until it's dropped, only its types, and a map takes nothing else. */
export const NPC_DRAG = 'application/x-gm-npc';

/** What a map's box needs to take a person dropped on it (docs/CO-GM.md, "NPC tokens"). */
export const npcDrop = (onNpc: (slug: string, e: DragEvent) => void) => ({
  onDragOver: (e: DragEvent) => {
    if (!e.dataTransfer.types.includes(NPC_DRAG)) return;
    e.preventDefault();
    e.stopPropagation();
  },
  onDrop: (e: DragEvent) => {
    const slug = e.dataTransfer.getData(NPC_DRAG);
    if (!slug) return;
    e.preventDefault();
    e.stopPropagation();
    onNpc(slug, e);
  },
});
