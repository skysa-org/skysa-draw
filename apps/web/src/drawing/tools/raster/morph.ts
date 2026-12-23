const FARTHEST = 0xffff;

/* eslint-disable functional/no-loop-statements, functional/no-let, functional/immutable-data -- a pass over every cell of a grid of millions, in plain loops over typed arrays written in place: a closure a cell is several times slower */

// https://theoryofcomputing.org/articles/v008a019/
const columnDistances = (
	mask: Uint8Array,
	width: number,
	height: number,
	kind: number,
	far: number
): Uint16Array => {
	const down = new Uint16Array(width * height);
	const cells = width * height;
	for (let i = 0; i < Math.min(width, cells); i++) down[i] = mask[i] === kind ? 0 : far;
	for (let i = width; i < cells; i++) {
		down[i] = mask[i] === kind ? 0 : Math.min(far, (down[i - width] ?? far) + 1);
	}
	for (let i = cells - width - 1; i >= 0; i--) {
		down[i] = Math.min(down[i] ?? far, (down[i + width] ?? far) + 1);
	}
	return down;
};

type Envelope = Readonly<{ at: Int32Array; lift: Float64Array; from: Float64Array }>;

const meeting = (envelope: Envelope, k: number, q: number, lift: number): number =>
	(lift - (envelope.lift[k] ?? 0)) / (2 * (q - (envelope.at[k] ?? 0)));

const envelopeRow = (
	down: Uint16Array,
	offset: number,
	width: number,
	far: number,
	limit: number,
	near: number,
	envelope: Envelope,
	out: Uint8Array
): void => {
	const { at, lift, from } = envelope;
	let count = 0;
	for (let q = 0; q < width; q++) {
		const g = down[offset + q] ?? far;
		if (g >= far) continue;
		const own = g * g + q * q;
		while (count > 0 && meeting(envelope, count - 1, q, own) <= (from[count - 1] ?? 0)) count--;
		from[count] = count === 0 ? -Infinity : meeting(envelope, count - 1, q, own);
		at[count] = q;
		lift[count] = own;
		count++;
	}
	if (count === 0) {
		out.fill(near ^ 1, offset, offset + width);
		return;
	}
	let k = 0;
	for (let x = 0; x < width; x++) {
		while (k + 1 < count && (from[k + 1] ?? 0) < x) k++;
		const q = at[k] ?? 0;
		out[offset + x] = x * x - 2 * x * q + (lift[k] ?? 0) <= limit ? near : near ^ 1;
	}
};

const distanceTest = (
	mask: Uint8Array,
	width: number,
	height: number,
	kind: number,
	radius: number,
	near: number
): Uint8Array => {
	const far = Math.min(FARTHEST, Math.floor(radius) + 1);
	const down = columnDistances(mask, width, height, kind, far);
	const out = new Uint8Array(width * height);
	const envelope: Envelope = {
		at: new Int32Array(width),
		lift: new Float64Array(width),
		from: new Float64Array(width),
	};
	const limit = radius * radius;
	for (let row = 0; row < height; row++) {
		envelopeRow(down, row * width, width, far, limit, near, envelope, out);
	}
	return out;
};

const rowSums = (mask: Uint8Array, width: number, height: number, radius: number): Uint16Array => {
	const sums = new Uint16Array(width * height);
	for (let row = 0; row < height; row++) {
		const offset = row * width;
		let sum = 0;
		for (let x = 0; x < Math.min(radius, width); x++) sum += mask[offset + x] ?? 0;
		for (let x = 0; x < width; x++) {
			sum += x + radius < width ? (mask[offset + x + radius] ?? 0) : 0;
			sums[offset + x] = sum;
			sum -= x - radius >= 0 ? (mask[offset + x - radius] ?? 0) : 0;
		}
	}
	return sums;
};

const addRow = (
	columns: Int32Array,
	sums: Uint16Array,
	row: number,
	width: number,
	sign: number
): void => {
	const offset = row * width;
	for (let x = 0; x < width; x++) columns[x] = (columns[x] ?? 0) + sign * (sums[offset + x] ?? 0);
};

const majorityRow = (
	columns: Int32Array,
	row: number,
	width: number,
	half: number,
	out: Uint8Array
): void => {
	const offset = row * width;
	for (let x = 0; x < width; x++) out[offset + x] = (columns[x] ?? 0) > half ? 1 : 0;
};

/**
 * The cells most of the square `2 * radius + 1` cells a side centered on
 * them is selected in: Photoshop's Smooth, which takes off what is smaller
 * than the square and fills in what is narrower, and rounds a corner.
 */
export const majorityOf = (
	mask: Uint8Array,
	width: number,
	height: number,
	radius: number
): Uint8Array => {
	const r = Math.max(0, Math.floor(radius));
	const sums = rowSums(mask, width, height, r);
	const columns = new Int32Array(width);
	const out = new Uint8Array(width * height);
	const half = ((2 * r + 1) * (2 * r + 1) - 1) / 2;
	for (let row = 0; row < Math.min(r, height); row++) addRow(columns, sums, row, width, 1);
	for (let row = 0; row < height; row++) {
		if (row + r < height) addRow(columns, sums, row + r, width, 1);
		majorityRow(columns, row, width, half, out);
		if (row - r >= 0) addRow(columns, sums, row - r, width, -1);
	}
	return out;
};

/* eslint-enable functional/no-loop-statements, functional/no-let, functional/immutable-data */

/** The cells within `radius` cells of a selected one, the selected ones too: a dilation by a disc. */
export const nearOf = (
	mask: Uint8Array,
	width: number,
	height: number,
	radius: number
): Uint8Array => distanceTest(mask, width, height, 1, radius, 1);

/**
 * The selected cells farther than `radius` cells from every unselected one:
 * an erosion by a disc. Cells off the grid are not read, so a grid that
 * must count them as unselected has a ring of them of its own.
 */
export const deepOf = (
	mask: Uint8Array,
	width: number,
	height: number,
	radius: number
): Uint8Array => distanceTest(mask, width, height, 0, radius, 0);
