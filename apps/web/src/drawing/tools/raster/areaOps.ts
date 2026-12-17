import { type Box, intersectBoxes } from '../../geometry.js';
import type { AreaMode, Region } from '../types.js';
import { addToArea, areaPolygons, boundsOf } from './area.js';
import {
	type AreaGrid,
	bothOf,
	fillOutline,
	gridAround,
	holdsBox,
	outlineOf,
	withoutOf,
} from './areaMask.js';
import { deepOf, majorityOf, nearOf } from './morph.js';
import type { Point } from './pixels.js';

/**
 * How Modify… changes the area, Photoshop's Select > Modify: four ways that
 * change its outline, and Feather, which sets how far its edge fades.
 */
export type AreaModify = 'expand' | 'contract' | 'smooth' | 'border' | 'feather';

/**
 * The radius each Modify… takes, in user units, whole ones, as Photoshop's
 * Select > Modify takes pixels: Expand, Contract and Smooth from 1 to 500,
 * Border from 1 to 200, and Feather from 0, a hard edge, to 250.
 */
export const MODIFY_LIMITS: Readonly<Record<AreaModify, Readonly<{ min: number; max: number }>>> = {
	expand: { min: 1, max: 500 },
	contract: { min: 1, max: 500 },
	smooth: { min: 1, max: 500 },
	border: { min: 1, max: 200 },
	feather: { min: 0, max: 250 },
};

/** A radius as Modify… takes it: rounded to a whole unit and held to `MODIFY_LIMITS`; the least for one that is not a number. */
export const modifyRadius = (how: AreaModify, radius: number): number => {
	const { min, max } = MODIFY_LIMITS[how];
	return Number.isNaN(radius) ? min : Math.min(max, Math.max(min, Math.round(radius)));
};

type Polygons = readonly (readonly Point[])[];

type Filled = Readonly<{ grid: AreaGrid; selected: Uint8Array }>;

const finiteBox = (box: Box | undefined): Box | undefined =>
	box !== undefined && [box.x, box.y, box.width, box.height].every(Number.isFinite)
		? box
		: undefined;

const overlapOf = (a: Box | undefined, b: Box | undefined): Box | undefined =>
	a === undefined || b === undefined ? undefined : intersectBoxes(a, b);

const joined = (a: string, b: string): string => (a === '' ? b : addToArea(a, b));

const differenceOf = (kept: string, taken: string): string | undefined => {
	const keeping = areaPolygons(kept);
	const box = finiteBox(boundsOf(keeping));
	if (box === undefined) return undefined;
	const taking = areaPolygons(taken);
	if (overlapOf(box, finiteBox(boundsOf(taking))) === undefined) return kept;
	const grid = gridAround(box, 0);
	return outlineOf(withoutOf(fillOutline(keeping, grid), fillOutline(taking, grid)), grid);
};

const intersectionOf = (a: string, b: string): string | undefined => {
	const first = areaPolygons(a);
	const second = areaPolygons(b);
	const box = overlapOf(finiteBox(boundsOf(first)), finiteBox(boundsOf(second)));
	if (box === undefined) return undefined;
	const grid = gridAround(box, 0);
	return outlineOf(bothOf(fillOutline(first, grid), fillOutline(second, grid)), grid);
};

const withPath = (region: Region, path: string | undefined): Region | undefined =>
	path === undefined ? undefined : { ...region, path };

const inverseOf = (region: Region, path: string | undefined): Region => ({
	...region,
	inverted: true,
	path: path ?? '',
});

/**
 * The area after a selection tool made `made` in `mode` over `there`, the
 * area selected before; `made` none for a click, which drops the area in
 * `new` and leaves it as it was in the others. `new` is `made`, plain;
 * `add` what either selects, `subtract` what `there` selects and `made`
 * does not, `intersect` what both select, an inverted `there` read as the
 * canvas outside its outline, so each is right for an inverse too. With
 * nothing selected, `add` is `made`, as `new` is, and `subtract` and
 * `intersect` select nothing, since nothing less anything, or anything
 * shared with nothing, is nothing. What is left keeps `there`'s feather;
 * nothing left is none. Adding over an inverse whose outline `made` covers
 * leaves the whole canvas, an inverse with an empty path (`inverseOf`).
 * The outline is written as the area writes every outline: absolute,
 * straight, closed subpaths, outer ones clockwise and holes the other way,
 * so that `nonzero` is their union (`Region.path`).
 */
export const combineAreas = (
	there: Region | undefined,
	made: string | undefined,
	mode: AreaMode
): Region | undefined => {
	if (made === undefined) return mode === 'new' ? undefined : there;
	if (mode === 'new') return { path: made, inverted: false, feather: 0 };
	if (there === undefined) {
		return mode === 'add' ? { path: made, inverted: false, feather: 0 } : undefined;
	}
	if (mode === 'add') {
		return there.inverted
			? inverseOf(there, differenceOf(there.path, made))
			: { ...there, path: joined(there.path, made) };
	}
	if (mode === 'subtract') {
		return there.inverted
			? { ...there, path: joined(there.path, made) }
			: withPath(there, differenceOf(there.path, made));
	}
	return there.inverted
		? withPath({ ...there, inverted: false }, differenceOf(made, there.path))
		: withPath(there, intersectionOf(there.path, made));
};

const filledAround = (polygons: Polygons, reach: number): Filled | undefined => {
	const box = finiteBox(boundsOf(polygons));
	if (box === undefined) return undefined;
	const grid = gridAround(box, reach);
	return { grid, selected: fillOutline(polygons, grid) };
};

const inCells = (grid: AreaGrid, units: number): number =>
	Math.max(1, Math.round(units / grid.cell));

const expanded = (polygons: Polygons, radius: number): Filled | undefined => {
	const filled = filledAround(polygons, radius);
	if (filled === undefined) return undefined;
	const { grid, selected } = filled;
	return { grid, selected: nearOf(selected, grid.width, grid.height, inCells(grid, radius)) };
};

const contracted = (polygons: Polygons, radius: number): Filled | undefined => {
	const filled = filledAround(polygons, 0);
	if (filled === undefined) return undefined;
	const { grid, selected } = filled;
	return { grid, selected: deepOf(selected, grid.width, grid.height, inCells(grid, radius)) };
};

const smoothed = (polygons: Polygons, radius: number): Filled | undefined => {
	const filled = filledAround(polygons, 0);
	if (filled === undefined) return undefined;
	const { grid, selected } = filled;
	return { grid, selected: majorityOf(selected, grid.width, grid.height, inCells(grid, radius)) };
};

const bordered = (polygons: Polygons, width: number): Filled | undefined => {
	const outside = Math.floor(width / 2);
	const filled = filledAround(polygons, outside);
	if (filled === undefined) return undefined;
	const { grid, selected } = filled;
	const out =
		outside === 0
			? selected
			: nearOf(selected, grid.width, grid.height, inCells(grid, outside));
	const inner = deepOf(selected, grid.width, grid.height, inCells(grid, width - outside));
	return { grid, selected: withoutOf(out, inner) };
};

const traced = (filled: Filled | undefined): string | undefined =>
	filled === undefined ? undefined : outlineOf(filled.selected, filled.grid);

const modifyPlain = (polygons: Polygons, how: AreaModify, radius: number): string | undefined => {
	if (how === 'expand') return traced(expanded(polygons, radius));
	if (how === 'contract') return traced(contracted(polygons, radius));
	if (how === 'smooth') return traced(smoothed(polygons, radius));
	return traced(bordered(polygons, radius));
};

const contractInverse = (
	region: Region,
	polygons: Polygons,
	radius: number,
	canvas: Box
): Region | undefined => {
	const grown = expanded(polygons, radius);
	if (grown === undefined) return inverseOf(region, undefined);
	if (holdsBox(grown.selected, grown.grid, canvas)) return undefined;
	return inverseOf(region, traced(grown));
};

/**
 * The area after Modify…: `expand` grows it by `radius` user units all
 * around, by the distance from it, so a corner grows round; `contract`
 * shrinks it by as much; `smooth` takes off what is smaller than a square
 * `radius` either side of each unit and fills what is narrower, as
 * Photoshop's Smooth does, by the majority of that square; `border` is a
 * band `radius` wide centered on the outline, a plain area. `radius` is
 * taken as `modifyRadius` takes it. `canvas` is the drawing's canvas, which
 * an inverted area is the rest of: its expand is the outline contracted and
 * its contract the outline expanded, so the canvas's edge stays where it is;
 * its smooth smooths the outline, and its border is the outline's. Keeps the
 * feather; none where nothing is left. `feather` changes the outline not at
 * all: it is the area as it was, faded `radius` either side of its outline.
 */
export const modifyArea = (
	region: Region,
	how: AreaModify,
	radius: number,
	canvas: Box
): Region | undefined => {
	const units = modifyRadius(how, radius);
	if (how === 'feather') return { ...region, feather: units };
	const polygons = areaPolygons(region.path);
	if (how === 'border') {
		return withPath({ ...region, inverted: false }, traced(bordered(polygons, units)));
	}
	if (!region.inverted) return withPath(region, modifyPlain(polygons, how, units));
	if (how === 'contract') return contractInverse(region, polygons, units, canvas);
	if (how === 'expand') return inverseOf(region, traced(contracted(polygons, units)));
	return inverseOf(region, traced(smoothed(polygons, units)));
};
