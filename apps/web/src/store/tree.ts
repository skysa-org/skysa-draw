import { ancestorPaths, basename, parentPath, ROOT } from '@skysa/storage';

/**
 * Flat folder paths in, a nested tree out, and a folder's list of drawings
 * from it: kept pure and apart from the components, so the shape of the
 * sidebar and of the list is testable without drawing anything. skysa-notes'
 * `store/tree.ts`, at 2e8d6a3528b203d7825576c53fbf1d581af22325, its notebooks
 * this app's folders (docs/decisions/0007-folders.md).
 */

/** Which end of the folders beside it a folder is pinned to (`store/pins.ts`). */
export type FolderPin = 'top' | 'bottom';

export interface FolderNode {
	readonly path: string;
	/** The final segment, which is the name the user sees. */
	readonly name: string;
	readonly children: readonly FolderNode[];
	/** Live drawings directly inside this folder. */
	readonly drawingCount: number;
	/** Pinned to the top or the bottom of its level on this device (`withPins`). */
	readonly pinned?: FolderPin | undefined;
}

export interface BuildFolderTreeInput {
	readonly paths: readonly string[];
	/** The path of every live drawing: counted, and a folder each is in drawn. */
	readonly drawingPaths?: readonly string[];
}

/** How many of `paths` each folder holds directly: one pass, as skysa-notes counts. */
const countsByFolder = (paths: readonly string[]): ReadonlyMap<string, number> =>
	paths.reduce(
		(counts, path) => counts.set(parentPath(path), (counts.get(parentPath(path)) ?? 0) + 1),
		new Map<string, number>()
	);

/**
 * `items` by the folder each is in, in one pass: the folders in the order their
 * first item came, and each one's items in the order they came. Added to in
 * place, as skysa-notes' `byParent` is: a copy of a folder's list for each item
 * added to it is half a million copies for a folder of a thousand, on every
 * save and every sync run.
 */
const byParent = <T>(items: readonly T[], pathOf: (item: T) => string): Map<string, T[]> =>
	items.reduce((groups, item) => {
		const folder = parentPath(pathOf(item));
		const group = groups.get(folder);
		if (group === undefined) return groups.set(folder, [item]);
		// eslint-disable-next-line functional/immutable-data -- a list this reduce made, seen by nothing else yet
		group.push(item);
		return groups;
	}, new Map<string, T[]>());

/**
 * The tree from the folder rows, and from every folder a drawing's path
 * implies: a drawing can sit in a folder whose row has not arrived from a sync
 * yet, and it should still be found somewhere rather than vanish. Siblings by
 * name. Each folder is put under its parent once, so a library of a thousand
 * folders is a thousand steps, not a million.
 */
export const buildFolderTree = (input: BuildFolderTreeInput): FolderNode[] => {
	const drawingPaths = input.drawingPaths ?? [];
	const counts = countsByFolder(drawingPaths);
	const seed = [...input.paths, ...drawingPaths.map(parentPath)].filter((path) => path !== ROOT);
	const all = [...new Set(seed.flatMap((path) => [...ancestorPaths(path), path]))];
	const under = byParent(all, (path) => path);
	const childrenOf = (parent: string): FolderNode[] =>
		[...(under.get(parent) ?? [])]
			.sort((a, b) => a.localeCompare(b))
			.map((path) => ({
				path,
				name: basename(path),
				children: childrenOf(path),
				drawingCount: counts.get(path) ?? 0,
			}));
	return childrenOf(ROOT);
};

/** Two nodes that say the same of their folder, their own fields compared. */
const sameNode = (a: FolderNode, b: FolderNode): boolean =>
	a.path === b.path &&
	a.name === b.name &&
	a.drawingCount === b.drawingCount &&
	a.pinned === b.pinned;

/**
 * `next`, with each folder that has not changed since `before`, nor anything
 * inside it, handed back as the node it was, and the whole tree as it was
 * where nothing in it changed: the tree is built again on every save and sync
 * run, and a row that compares what it is given by identity is then only drawn
 * again for what changed.
 */
export const keptTree = (
	before: readonly FolderNode[] | undefined,
	next: readonly FolderNode[]
): readonly FolderNode[] => {
	if (before === undefined) return next;
	const was = new Map(before.map((node) => [node.path, node]));
	const kept = next.map((node) => {
		const old = was.get(node.path);
		const children = keptTree(old?.children, node.children);
		if (old !== undefined && sameNode(old, node) && children === old.children) return old;
		return children === node.children ? node : { ...node, children };
	});
	return kept.length === before.length && kept.every((node, at) => node === before[at])
		? before
		: kept;
};

/**
 * Those pinned to the top first, then the rest, then those pinned to the
 * bottom, each in the order it came in: a pin moves a row among the rows
 * beside it without changing how they are otherwise sorted.
 */
const pinnedToEnds = <T>(items: readonly T[], pinOf: (item: T) => FolderPin | undefined): T[] => [
	...items.filter((item) => pinOf(item) === 'top'),
	...items.filter((item) => pinOf(item) === undefined),
	...items.filter((item) => pinOf(item) === 'bottom'),
];

const NONE: ReadonlySet<string> = new Set();

/**
 * The tree with the folders pinned to the top first at each level, and those
 * pinned to the bottom last: a pin is among the folders beside it, under its
 * own parent, not over the whole tree.
 */
export const withPins = (
	tree: readonly FolderNode[],
	top: ReadonlySet<string>,
	bottom: ReadonlySet<string> = NONE
): FolderNode[] =>
	pinnedToEnds(
		tree.map((node) => ({
			...node,
			pinned: top.has(node.path) ? 'top' : bottom.has(node.path) ? 'bottom' : undefined,
			children: withPins(node.children, top, bottom),
		})),
		(node) => node.pinned
	);

/** The folder at `path` in this tree, at any depth, if it is there. */
export const findFolder = (tree: readonly FolderNode[], path: string): FolderNode | undefined =>
	tree.reduce<FolderNode | undefined>(
		(found, node) => found ?? (node.path === path ? node : findFolder(node.children, path)),
		undefined
	);

/** Every live drawing beneath a folder, at any depth: what its row counts and its delete takes. */
export const drawingsUnderNode = (node: FolderNode): number =>
	node.children.reduce((total, child) => total + drawingsUnderNode(child), node.drawingCount);

/** A folder and every folder inside it, at any depth, as the sidebar lists them. */
const inSidebarOrder = (node: FolderNode): string[] => [
	node.path,
	...node.children.flatMap(inSidebarOrder),
];

/** Every folder in the tree, at any depth, as the sidebar lists them. */
export const folderPathsOf = (tree: readonly FolderNode[]): string[] =>
	tree.flatMap(inSidebarOrder);

/** Drawings, or anything with a path, together under the folder each is in. */
export interface Group<T> {
	/** The folder's path. */
	readonly path: string;
	readonly items: readonly T[];
}

/**
 * A folder's list, from every drawing under it (docs/decisions/0007-folders.md;
 * skysa-notes' record 0009, "A notebook lists what is inside it"): its own
 * drawings first, then each folder's inside it, at any depth, together and in
 * the order the sidebar has the folders, the pinned first at each level and
 * those pinned to the bottom last, and each before the ones inside it. The
 * root's list is every drawing in the source, the ones at the top of it first.
 * Within a group the drawings keep the order they came in, the pinned first.
 *
 * The tree and the drawings are separate queries, so a drawing can arrive in
 * a folder the tree does not have yet; its group goes after the rest, by
 * path, rather than nowhere. A group with nothing in it is left out.
 */
export const groupedUnder = <T extends Readonly<{ path: string }>>(
	items: readonly T[],
	folder: string,
	tree: readonly FolderNode[] | undefined,
	pinned: (item: T) => boolean = () => false
): Group<T>[] => {
	const node = tree === undefined || folder === ROOT ? undefined : findFolder(tree, folder);
	const known =
		folder === ROOT
			? [ROOT, ...(tree ?? []).flatMap(inSidebarOrder)]
			: node === undefined
				? [folder]
				: inSidebarOrder(node);
	const byFolder = byParent(items, (item) => item.path);
	const inTree = new Set(known);
	const unknown = [...byFolder.keys()]
		.filter((path) => !inTree.has(path))
		.sort((a, b) => a.localeCompare(b));
	return [...known, ...unknown].flatMap((path) => {
		const here = byFolder.get(path) ?? [];
		return here.length === 0
			? []
			: [
					{
						path,
						items: [...here.filter(pinned), ...here.filter((item) => !pinned(item))],
					},
				];
	});
};
