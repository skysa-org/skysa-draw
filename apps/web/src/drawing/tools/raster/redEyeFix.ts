import { wholePixelsWithin } from './pixelBox.js';
import { floodFrom } from './pixels.js';

/** The pixels as the canvas gives them: RGBA, straight alpha, row by row. */
export type Pixels = Readonly<{ data: Uint8ClampedArray; width: number; height: number }>;

/** A rectangle of pixels, in the pixels given. */
export type PixelBox = Readonly<{ x: number; y: number; width: number; height: number }>;

/** What to correct, all in the pixels given. */
export type RedEyeRequest = Readonly<{
	/** Where the pupil may be grown: no pixel outside them changes. */
	pixels: Pixels;
	/** Where the pupil's seed is looked for: kept inside the pixels. */
	search: PixelBox;
	/** Where the user aimed: the click, or the middle of the box dragged. */
	at: Readonly<{ x: number; y: number }>;
	/** Pupil size, 0 to 1: from the reddest core alone to all the red out to the pink rim. */
	pupilSize: number;
	/** Darken amount, 0 to 1: from the mean of green and blue to black. */
	darken: number;
	/** How much the area selected covers each pixel, as the alpha of RGBA the pixels' size; none for no area. */
	coverage?: Uint8ClampedArray;
}>;

/**
 * What came of it: a pupil corrected; none found, no pixel in the search
 * being red enough; or red found only where the area selected does not reach.
 */
export type RedEyeOutcome = 'corrected' | 'notFound' | 'outsideArea';

export type RedEyeResult = Readonly<{
	outcome: RedEyeOutcome;
	/** The pixels corrected: a copy of the ones given, the same bytes where nothing changed. */
	data: Uint8ClampedArray;
	/** How many pixels changed: none unless the outcome is `corrected`. */
	changed: number;
}>;

// https://gitlab.gnome.org/GNOME/gegl/-/blob/master/operations/common-gpl3+/red-eye-removal.c
const RED_OVER_GREEN = 0.5133333;

/** The least redness, as a share of brightness, a pixel needs to be a pupil's seed. */
export const SEED_REDNESS = 0.25;

const SEED_LEAD = 40;

/**
 * The least redness any pixel of a pupil has, whatever the Pupil size:
 * above flushed skin (`220, 140, 130` is 0.14), a warm brown (`150, 90, 60`
 * is 0.10), a brown iris (`120, 80, 50` is 0.04) and the pink corner of the
 * eye (`220, 140, 140` is 0.16); below a pink rim (`200, 110, 120` is 0.19).
 */
export const PUPIL_FLOOR = 0.18;

const PUPIL_LEAD = 16;

const CORE_REACH = 0.85;

const BLEND_SPAN = 0.3;

const channel = (data: Uint8ClampedArray, offset: number): number => data[offset] ?? 0;

const leadOf = (r: number, g: number, b: number): number => r - Math.max(g, b) - Math.max(0, g - b);

const leadAt = (data: Uint8ClampedArray, index: number): number => {
	const offset = index * 4;
	return leadOf(channel(data, offset), channel(data, offset + 1), channel(data, offset + 2));
};

/** A pixel's redness, 0 to 1 (step 1): red's lead (`leadOf`) as a share of its brightness. */
export const rednessOf = (r: number, g: number, b: number): number => {
	const sum = r + g + b;
	return sum > 0 ? Math.max(0, leadOf(r, g, b)) / sum : 0;
};

const rednessAt = (data: Uint8ClampedArray, index: number): number => {
	const offset = index * 4;
	return rednessOf(channel(data, offset), channel(data, offset + 1), channel(data, offset + 2));
};

const seedLike = (data: Uint8ClampedArray, index: number): boolean => {
	const offset = index * 4;
	return (
		channel(data, offset + 3) > 0 &&
		leadAt(data, index) >= SEED_LEAD &&
		rednessAt(data, index) >= SEED_REDNESS &&
		RED_OVER_GREEN * channel(data, offset) >= channel(data, offset + 1)
	);
};

const smooth = (low: number, high: number, value: number): number => {
	const t = Math.min(1, Math.max(0, (value - low) / (high - low)));
	return t * t * (3 - 2 * t);
};

const unit = (value: number, otherwise: number): number =>
	Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : otherwise;

/* eslint-disable functional/immutable-data -- masks, queues and the pixels themselves are filled in place, as the fill's flood is; a copy per pixel would be the whole picture */
type Found = Readonly<{ seed: number | undefined; outside: boolean }>;

const findSeed = (
	request: RedEyeRequest,
	search: PixelBox,
	covered: (index: number) => number
): Found => {
	const { data, width } = request.pixels;
	const falloff = Math.max(1, Math.max(search.width, search.height) / 4);
	const best = new Float64Array(3);
	new Uint8Array(search.width * search.height).forEach((_, k) => {
		const x = search.x + (k % search.width);
		const y = search.y + Math.floor(k / search.width);
		const index = y * width + x;
		if (!seedLike(data, index)) return;
		if (!(covered(index) > 0)) {
			best[2] = 1;
			return;
		}
		const distance = Math.hypot(x + 0.5 - request.at.x, y + 0.5 - request.at.y);
		const score = rednessAt(data, index) / (1 + (distance / falloff) ** 2);
		if (score <= (best[0] ?? 0)) return;
		best[0] = score;
		best[1] = index + 1;
	});
	const found = best[1] ?? 0;
	return { seed: found > 0 ? found - 1 : undefined, outside: best[2] === 1 };
};

// https://learnopencv.com/automatic-red-eye-remover-using-opencv-cpp-python/
const corrected = (
	data: Uint8ClampedArray,
	pupil: Uint8Array,
	weight: (index: number) => number,
	darken: number
): Readonly<{ data: Uint8ClampedArray; changed: number }> => {
	const out = new Uint8ClampedArray(data);
	const tally = new Uint32Array(1);
	pupil.forEach((on, index) => {
		if (on !== 1) return;
		const w = weight(index);
		if (!(w > 0)) return;
		const offset = index * 4;
		const neutral =
			((channel(data, offset + 1) + channel(data, offset + 2)) / 2) * (1 - darken);
		const next = [0, 1, 2].map((c) => {
			const value = channel(data, offset + c);
			return Math.round(value + (neutral - value) * w);
		});
		if (next.every((value, c) => value === channel(data, offset + c))) return;
		tally[0] = (tally[0] ?? 0) + 1;
		next.forEach((value, c) => {
			out[offset + c] = value;
		});
	});
	return { data: out, changed: tally[0] ?? 0 };
};
/* eslint-enable functional/immutable-data */

const unchanged = (data: Uint8ClampedArray, outcome: RedEyeOutcome): RedEyeResult => ({
	outcome,
	data: new Uint8ClampedArray(data),
	changed: 0,
});

/**
 * The red pupil near `at` corrected (the four steps above): the pixels with
 * it made a dark neutral, and how many changed. Nothing changes where no
 * pixel in the search is red enough to be a pupil, or where all that is lies
 * outside the area selected; the outcome says which.
 */
export const fixRedEye = (request: RedEyeRequest): RedEyeResult => {
	const { data, width, height } = request.pixels;
	const pupilSize = unit(request.pupilSize, 0.5);
	const darken = unit(request.darken, 0.5);
	const { coverage } = request;
	const covered = (index: number): number =>
		coverage === undefined ? 1 : channel(coverage, index * 4 + 3) / 255;
	const search = wholePixelsWithin(request.search, width, height);
	if (search === undefined) return unchanged(data, 'notFound');
	const { seed, outside } = findSeed(request, search, covered);
	if (seed === undefined) return unchanged(data, outside ? 'outsideArea' : 'notFound');

	const count = width * height;
	const start = new Uint8Array(count).map((_, index) => (index === seed ? 1 : 0));
	const core = floodFrom(
		width,
		height,
		start,
		(index) => seedLike(data, index) && covered(index) > 0
	);
	const size = core.reduce((sum, on) => sum + on, 0);
	const mean =
		core.reduce((sum, on, index) => (on === 1 ? sum + rednessAt(data, index) : sum), 0) / size;
	const low = PUPIL_FLOOR + (mean - PUPIL_FLOOR) * CORE_REACH * (1 - pupilSize);
	const high = low + (mean - low) * BLEND_SPAN;
	const near = (index: number): boolean =>
		channel(data, index * 4 + 3) > 0 &&
		leadAt(data, index) >= PUPIL_LEAD &&
		rednessAt(data, index) >= low;
	const pupil = floodFrom(
		width,
		height,
		core.map((on, index) => (on === 1 && near(index) ? 1 : 0)),
		near
	);
	const made = corrected(
		data,
		pupil,
		(index) => smooth(low, high, rednessAt(data, index)) * covered(index),
		darken
	);
	if (made.changed === 0)
		return unchanged(data, coverage === undefined ? 'notFound' : 'outsideArea');
	return { outcome: 'corrected', data: made.data, changed: made.changed };
};
