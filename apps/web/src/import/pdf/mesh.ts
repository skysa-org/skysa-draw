import { type Box, isNumber } from './svg.js';

const SIDE = { perUnit: 2, least: 256, most: 1_024 } as const;

const EDGE = 1e-6;

type MeshPixels = Readonly<{
	width: number;
	height: number;
	data: Uint8ClampedArray<ArrayBuffer>;
	box: Box;
}>;

type Mesh = Readonly<{ xy: ArrayLike<number>; rgb: ArrayLike<number>; corners: number }>;

const meshOf = (value: unknown): Mesh | undefined => {
	if (!Array.isArray(value) || value[0] !== 'Mesh') return undefined;
	const [, , positions, colors, count] = value as readonly unknown[];
	if (!ArrayBuffer.isView(positions) || !ArrayBuffer.isView(colors) || !isNumber(count)) {
		return undefined;
	}
	const xy = positions as unknown as ArrayLike<number>;
	const rgb = colors as unknown as ArrayLike<number>;
	const corners = Math.min(count, Math.floor(xy.length / 2), Math.floor(rgb.length / 4));
	return { xy, rgb, corners: corners - (corners % 3) };
};

const where = (
	[low, high]: readonly [number, number],
	slope: number,
	offset: number
): readonly [number, number] => {
	if (slope === 0) return offset >= -EDGE ? [low, high] : [1, 0];
	const at = (-EDGE - offset) / slope;
	return slope > 0 ? [Math.max(low, at), high] : [low, Math.min(high, at)];
};

const unit = (weight: number): number => (weight < 0 ? 0 : weight > 1 ? 1 : weight);

const paintTriangle = (
	data: Uint8ClampedArray,
	width: number,
	height: number,
	{ xy, rgb }: Readonly<{ xy: Float64Array; rgb: ArrayLike<number> }>,
	[a, b, c]: readonly [number, number, number]
): void => {
	const [ax = 0, ay = 0, bx = 0, by = 0, cx = 0, cy = 0] = [
		xy[a * 2],
		xy[a * 2 + 1],
		xy[b * 2],
		xy[b * 2 + 1],
		xy[c * 2],
		xy[c * 2 + 1],
	];
	const area = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay);
	if (!(Math.abs(area) > 1e-12)) return;
	const top = Math.max(0, Math.floor(Math.min(ay, by, cy)));
	const bottom = Math.min(height - 1, Math.ceil(Math.max(ay, by, cy)));
	if (bottom < top) return;
	const sb = (cy - ay) / area;
	const sc = -(by - ay) / area;
	const sa = -sb - sc;
	const color = (corner: number, channel: number): number => rgb[corner * 4 + channel] ?? 0;
	new Uint8Array(bottom - top + 1).forEach((_, at) => {
		const row = top + at;
		const y = row + 0.5;
		const ob = (-ax * (cy - ay) - (cx - ax) * (y - ay)) / area;
		const oc = ((bx - ax) * (y - ay) + ax * (by - ay)) / area;
		const oa = 1 - ob - oc;
		const [low, high] = where(where(where([-Infinity, Infinity], sa, oa), sb, ob), sc, oc);
		const first = Math.max(0, Math.ceil(low - 0.5));
		const last = Math.min(width - 1, Math.floor(high - 0.5));
		if (last < first) return;
		const pixels = new Uint8ClampedArray((last - first + 1) * 4).map((_, index) => {
			const channel = index & 3;
			if (channel === 3) return 255;
			const x = first + (index >> 2) + 0.5;
			return (
				unit(sa * x + oa) * color(a, channel) +
				unit(sb * x + ob) * color(b, channel) +
				unit(sc * x + oc) * color(c, channel)
			);
		});
		data.set(pixels, (row * width + first) * 4);
	});
};

/**
 * What painting a mesh may cost, in pixels a triangle's box covers in the
 * picture, each triangle counted as `perTriangle` more however small: a
 * page's meshes together at most `work`, a few seconds' painting at worst,
 * since it is painted a batch at a time and the read's deadline can stop it
 * between two, which thirty-two large meshes, a lattice over a picture
 * 1,024 across costing about two million, or eight function shadings at
 * their finest fit in; a mesh of more than `triangles` triangles not looked
 * at one by one; and a batch, painted between two turns of the reader so
 * the tab and the read's deadline go on, at most `batch`, a few hundredths
 * of a second.
 */
export const MESH_LIMITS = {
	work: 2 ** 26,
	perTriangle: 8,
	triangles: 2 ** 21,
	batch: 2 ** 18,
} as const;

type Batch = readonly [number, number];

/**
 * A mesh to be painted: its picture, clear until each batch is painted into
 * it, what painting it costs (`MESH_LIMITS`), and its triangles in batches.
 */
export type MeshPainting = Readonly<{
	pixels: MeshPixels;
	work: number;
	batches: readonly Batch[];
	paint: (batch: Batch) => void;
}>;

const costOf = (placed: Float64Array, triangle: number, width: number, height: number): number => {
	const corner = (at: number, axis: number): number =>
		placed[(triangle * 3 + at) * 2 + axis] ?? NaN;
	const span = (axis: number, side: number): number => {
		const ends = [corner(0, axis), corner(1, axis), corner(2, axis)];
		const low = Math.max(0, Math.floor(Math.min(...ends)));
		const high = Math.min(side - 1, Math.ceil(Math.max(...ends)));
		return high >= low ? high - low + 1 : 0;
	};
	return span(0, width) * span(1, height) + MESH_LIMITS.perTriangle;
};

/**
 * A mesh or function shading, as pdf.js describes it, to be painted as a
 * picture of the box its triangles cover; `undefined` for one that is not a
 * mesh, covers nothing, or has more than `MESH_LIMITS.triangles` triangles.
 */
export const meshPainting = (value: unknown): MeshPainting | undefined => {
	const mesh = meshOf(value);
	if (mesh === undefined || mesh.corners < 3) return undefined;
	if (mesh.corners / 3 > MESH_LIMITS.triangles) return undefined;
	const { xy, rgb, corners } = mesh;
	const box = new Uint8Array(corners).reduce<Box>(
		([x0, y0, x1, y1], _, at) => {
			const [x = NaN, y = NaN] = [xy[at * 2], xy[at * 2 + 1]];
			return Number.isFinite(x) && Number.isFinite(y)
				? [Math.min(x0, x), Math.min(y0, y), Math.max(x1, x), Math.max(y1, y)]
				: [x0, y0, x1, y1];
		},
		[Infinity, Infinity, -Infinity, -Infinity]
	);
	const [x0, y0, x1, y1] = box;
	const longer = Math.max(x1 - x0, y1 - y0);
	if (!(x1 > x0 && y1 > y0 && Number.isFinite(longer))) return undefined;
	const side = Math.min(SIDE.most, Math.max(SIDE.least, Math.ceil(longer * SIDE.perUnit)));
	const width = Math.max(1, Math.ceil(((x1 - x0) / longer) * side));
	const height = Math.max(1, Math.ceil(((y1 - y0) / longer) * side));
	const [sx, sy] = [width / (x1 - x0), height / (y1 - y0)];
	const placed = new Float64Array(corners * 2).map((_, at) =>
		at % 2 === 0 ? ((xy[at] ?? NaN) - x0) * sx : ((xy[at] ?? NaN) - y0) * sy
	);
	const costs = new Float64Array(corners / 3).map((_, triangle) =>
		costOf(placed, triangle, width, height)
	);
	const batched = costs.reduce<
		Readonly<{ batches: readonly Batch[]; from: number; sum: number; work: number }>
	>(
		(sofar, cost, triangle) =>
			sofar.sum > 0 && sofar.sum + cost > MESH_LIMITS.batch
				? {
						batches: [...sofar.batches, [sofar.from, triangle]],
						from: triangle,
						sum: cost,
						work: sofar.work + cost,
					}
				: { ...sofar, sum: sofar.sum + cost, work: sofar.work + cost },
		{ batches: [], from: 0, sum: 0, work: 0 }
	);
	const data = new Uint8ClampedArray(width * height * 4);
	return {
		pixels: { width, height, data, box },
		work: batched.work,
		batches: [...batched.batches, [batched.from, costs.length]],
		paint: ([from, to]) =>
			new Uint8Array(to - from).forEach((_, at) => {
				const triangle = from + at;
				paintTriangle(data, width, height, { xy: placed, rgb }, [
					triangle * 3,
					triangle * 3 + 1,
					triangle * 3 + 2,
				]);
			}),
	};
};
