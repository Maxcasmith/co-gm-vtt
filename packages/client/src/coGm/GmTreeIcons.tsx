const FOLDER = 'M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z';
const PATHS = {
  folder: FOLDER,
  folderOpen: 'M6 14l1.5-2.9A2 2 0 0 1 9.2 10H20a2 2 0 0 1 1.9 2.5l-1.5 6a2 2 0 0 1-2 1.5H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h3.9a2 2 0 0 1 1.7.9l.8 1.2a2 2 0 0 0 1.7.9H18a2 2 0 0 1 2 2v2',
  folderPlus: `${FOLDER}M12 10v6M9 13h6`,
  filePlus: 'M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7zM14 2v4a2 2 0 0 0 2 2h4M12 12v6M9 15h6',
};

/** The folder tree's drawn icons (GmTree, PickStart), in the colour and size of the text around them. */
export function TreeIcon({ icon }: { icon: keyof typeof PATHS }) {
  return <svg className="gm-tree-svg" viewBox="0 0 24 24" aria-hidden="true"><path d={PATHS[icon]} /></svg>;
}
