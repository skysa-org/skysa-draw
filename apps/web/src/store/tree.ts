import { ancestorPaths, basename, parentPath, ROOT } from '@skysa/draw-core';

/**
 * Flat folder paths and drawing paths in, a nested folder tree out. Kept pure
 * and separate from the components so the sidebar's shape is testable without
 * rendering anything (ported from skysa-notes' `store/tree.ts`).
 */
export interface FolderNode {
	readonly path: string;
	/** Final segment, which is the name the user sees. */
	readonly name: string;
	readonly children: readonly FolderNode[];
	/** Number of live drawings directly inside this folder. */
	readonly drawingCount: number;
}

export interface BuildFolderTreeInput {
	readonly paths: readonly string[];
	/** Path of every live drawing, used to count drawings per folder and imply missing parents. */
	readonly drawingPaths?: readonly string[];
}

const countsByFolder = (paths: readonly string[]): Map<string, number> =>
	paths.reduce(
		(counts, path) => counts.set(parentPath(path), (counts.get(parentPath(path)) ?? 0) + 1),
		new Map<string, number>()
	);

/**
 * Builds the tree from folder rows, plus any folder implied by a live drawing's
 * path so a synced drawing whose folder row has not arrived yet still shows.
 */
export const buildFolderTree = (input: BuildFolderTreeInput): FolderNode[] => {
	const drawingPaths = input.drawingPaths ?? [];
	const counts = countsByFolder(drawingPaths);
	const seed = [...input.paths, ...drawingPaths.map(parentPath)].filter((path) => path !== ROOT);
	const all = new Set(seed.flatMap((path) => [...ancestorPaths(path), path]));
	const under = [...all].reduce((groups, path) => {
		const parent = parentPath(path);
		const siblings = groups.get(parent);
		if (siblings === undefined) return groups.set(parent, [path]);
		// eslint-disable-next-line functional/immutable-data
		siblings.push(path);
		return groups;
	}, new Map<string, string[]>());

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

/** Total live drawings in `node` and all folders beneath it. */
export const drawingsUnder = (node: FolderNode): number =>
	node.children.reduce((total, child) => total + drawingsUnder(child), node.drawingCount);

/** Flatten the tree in sidebar order, carrying each node's nesting depth. */
export const flattenTree = (
	tree: readonly FolderNode[],
	depth = 0
): readonly Readonly<{ node: FolderNode; depth: number }>[] =>
	tree.flatMap((node) => [{ node, depth }, ...flattenTree(node.children, depth + 1)]);
