import { ROOT } from '@skysa/storage';
import { describe, expect, it } from 'vitest';

import {
	buildFolderTree,
	drawingsUnderNode,
	findFolder,
	type FolderNode,
	groupedUnder,
	keptTree,
	withPins,
} from '../../src/store/tree.js';

const names = (tree: readonly FolderNode[]): unknown[] =>
	tree.map((node) =>
		node.children.length === 0 ? node.path : [node.path, names(node.children)]
	);

describe('buildFolderTree', () => {
	it('nests the folders, siblings by name, and draws the ones only a drawing implies', () => {
		const tree = buildFolderTree({
			paths: ['Work', 'Work/Q3', 'Ideas'],
			drawingPaths: ['Pulled/Deep/a.svg', 'Work/b.svg', 'Work/c.svg', 'loose.svg'],
		});

		expect(names(tree)).toEqual(['Ideas', ['Pulled', ['Pulled/Deep']], ['Work', ['Work/Q3']]]);
		expect(findFolder(tree, 'Work')?.drawingCount).toBe(2);
		expect(findFolder(tree, 'Pulled')?.drawingCount).toBe(0);
		expect(drawingsUnderNode(findFolder(tree, 'Pulled') as FolderNode)).toBe(1);
	});
});

describe('keptTree', () => {
	it('hands back what did not change as it was, and the whole tree where nothing did', () => {
		const before = buildFolderTree({ paths: ['A', 'B', 'B/C'] });
		const same = buildFolderTree({ paths: ['A', 'B', 'B/C'] });
		expect(keptTree(before, same)).toBe(before);

		const changed = keptTree(
			before,
			buildFolderTree({ paths: ['A', 'B', 'B/C'], drawingPaths: ['B/C/x.svg'] })
		);
		expect(changed).not.toBe(before);
		expect(changed[0]).toBe(before[0]);
		expect(changed[1]).not.toBe(before[1]);
	});
});

describe('withPins', () => {
	it('puts the pinned first and the bottom-pinned last, among the folders beside them', () => {
		const tree = buildFolderTree({ paths: ['A', 'B', 'C', 'C/x', 'C/y'] });

		const pinned = withPins(tree, new Set(['C', 'C/y']), new Set(['A']));

		expect(pinned.map((node) => [node.path, node.pinned])).toEqual([
			['C', 'top'],
			['B', undefined],
			['A', 'bottom'],
		]);
		expect(pinned[0]?.children.map((node) => node.path)).toEqual(['C/y', 'C/x']);
	});
});

describe('groupedUnder', () => {
	const at = (path: string) => ({ path });
	const tree = buildFolderTree({ paths: ['Work', 'Work/Q3', 'Work/Q3/Deep', 'Ideas'] });
	const items = [
		at('Work/Q3/Deep/a.svg'),
		at('loose.svg'),
		at('Work/b.svg'),
		at('Ideas/c.svg'),
		at('Work/Q3/d.svg'),
		at('Work/e.svg'),
	];

	it('lists a folder’s own first, then each folder inside it in the sidebar’s order', () => {
		const groups = groupedUnder(
			items.filter((item) => item.path.startsWith('Work/')),
			'Work',
			tree
		);

		expect(groups.map((group) => [group.path, group.items.map((item) => item.path)])).toEqual([
			['Work', ['Work/b.svg', 'Work/e.svg']],
			['Work/Q3', ['Work/Q3/d.svg']],
			['Work/Q3/Deep', ['Work/Q3/Deep/a.svg']],
		]);
	});

	it('lists every drawing at the root, the loose ones first, then each folder by the tree', () => {
		const groups = groupedUnder(items, '', tree);

		expect(groups.map((group) => group.path)).toEqual([
			'',
			'Ideas',
			'Work',
			'Work/Q3',
			'Work/Q3/Deep',
		]);
	});

	it('puts a folder the tree has not caught up with last, the pinned first within a group', () => {
		const groups = groupedUnder(
			[at('New/z.svg'), at('Ideas/a.svg'), at('Ideas/b.svg')],
			'',
			tree,
			(item) => item.path === 'Ideas/b.svg'
		);

		expect(groups.map((group) => [group.path, group.items.map((item) => item.path)])).toEqual([
			['Ideas', ['Ideas/b.svg', 'Ideas/a.svg']],
			['New', ['New/z.svg']],
		]);
	});
});

describe('a big library', () => {
	// What every save and every sync run asks again: a thousand folders, ten
	// thousand drawings. Quadratic, it took about two seconds each.
	const folders = Array.from({ length: 1000 }, (_, at) => `F${String(at % 50)}/G${String(at)}`);
	const drawings = Array.from({ length: 10_000 }, (_, at) => ({
		path: `${folders[at % folders.length] ?? ''}/d${String(at)}.svg`,
	}));

	// Linear, it takes tens of milliseconds, more under the coverage run's
	// instrumentation on a shared runner; the bound sits well clear of that
	// and well under the two seconds the quadratic version took.
	it('builds the tree and groups the list in well under half a second', () => {
		const started = performance.now();
		const tree = withPins(
			buildFolderTree({ paths: folders, drawingPaths: drawings.map((each) => each.path) }),
			new Set(['F1']),
			new Set()
		);
		const groups = groupedUnder(drawings, ROOT, tree);
		const took = performance.now() - started;

		expect(groups).toHaveLength(1000);
		expect(groups.reduce((sum, group) => sum + group.items.length, 0)).toBe(10_000);
		expect(took).toBeLessThan(500);
	});
});
