// The folder tree's shape (GmTree.tsx): nested folders first then items, a search, and the rows on screen.
import { describe, expect, it } from 'vitest';
import type { GmTree } from 'shared';
import { buildTree, kindForFolder, onlyKind, visibleRows, type TreeNode } from './gmTreeModel.ts';

const TREE: GmTree = {
  folders: ['Act 1/Ashford', 'Act 1', 'Bestiary'],
  items: [
    { key: 'npc/odile', kind: 'npc', id: 'odile', name: 'Odile Varn', folder: 'Act 1/Ashford' },
    { key: 'settlement/ashford', kind: 'settlement', id: 'ashford', name: 'Ashford', folder: 'Act 1/Ashford' },
    { key: 'scene/crypt', kind: 'scene', id: 'crypt', name: 'Crypt', folder: 'Act 1' },
    { key: 'encounter/ambush', kind: 'encounter', id: 'ambush', name: 'Ambush', folder: '' },
  ],
};
const names = (rows: { node: TreeNode; depth: number }[]) => rows.map(({ node, depth }) => `${'  '.repeat(depth)}${node.type === 'folder' ? `${node.name}/` : node.item.name}`);

describe('the folder tree', () => {
  it('nests folders, folders first then items, each by name', () => {
    expect(names(visibleRows(buildTree(TREE), new Set(['Act 1', 'Act 1/Ashford'])))).toEqual([
      'Act 1/', '  Ashford/', '    Ashford', '    Odile Varn', '  Crypt', 'Bestiary/', 'Ambush',
    ]);
  });

  it('shows a closed folder without what is in it', () => {
    expect(names(visibleRows(buildTree(TREE), new Set()))).toEqual(['Act 1/', 'Bestiary/', 'Ambush']);
  });

  it('searches items by name, keeping the folders on the way, all of a folder whose name matches, opened', () => {
    expect(names(visibleRows(buildTree(TREE, 'odile'), new Set(), true))).toEqual(['Act 1/', '  Ashford/', '    Odile Varn']);
    expect(names(visibleRows(buildTree(TREE, 'ashford'), new Set(), true))).toEqual(['Act 1/', '  Ashford/', '    Ashford', '    Odile Varn']);
    expect(buildTree(TREE, 'nobody')).toEqual([]);
  });

  it('keeps one kind, and only the folders on the way to it', () => {
    expect(onlyKind(TREE, 'scene')).toEqual({ folders: ['Act 1'], items: [TREE.items[2]] });
    expect(onlyKind(TREE, 'npc').folders).toEqual(['Act 1/Ashford', 'Act 1']);
  });

  it("picks Create's kind from the kind's own folder (renamed, or one inside it), else the one kind in it", () => {
    const tree: GmTree = { ...TREE, defaults: { npc: 'Cast', faction: 'Cast/Houses', quest: 'Quests', encounter: '' } };
    expect(kindForFolder(tree, 'Cast')).toBe('npc');
    expect(kindForFolder(tree, 'Cast/Villains')).toBe('npc');
    expect(kindForFolder(tree, 'Cast/Houses/Minor')).toBe('faction');
    expect(kindForFolder(tree, 'Act 1')).toBe('scene');
    // Mixed, empty, a record's folder, the top: nothing to go on.
    for (const folder of ['Act 1/Ashford', 'Bestiary', 'Quests', '']) expect(kindForFolder(tree, folder)).toBeUndefined();
  });
});
