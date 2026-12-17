import {
	type Box,
	boxOf,
	cropOf,
	halved,
	hasSource,
	type Level,
	levelOf,
	type Picture,
	type Pixels,
	radiusFor,
	writeHole,
} from './level.js';
import {
	fillFromEdge,
	matchAtRandom,
	matchFromCoarser,
	matchPass,
	measureMatches,
	vote,
} from './patchMatch.js';

const INPAINT_TUNING = {
	patchRadius: 3,
	bandReach: 1,
	bandMinimum: 32,
	coarsestHole: 24,
	smallestSide: 24,
	rounds: { coarsest: 8, between: 4, finest: 2 },
	passes: 2,
	guide: 0.05,
	seed: 0x2f6b_4c1d,
} as const;

/** The band around `hole` that sources are drawn from: its box grown on every side, inside the picture. */
export const bandAround = (hole: Box, width: number, height: number): Box => {
	const reach = Math.max(
		INPAINT_TUNING.bandMinimum,
		Math.ceil(INPAINT_TUNING.bandReach * Math.max(hole.width, hole.height))
	);
	const x = Math.max(0, hole.x - reach);
	const y = Math.max(0, hole.y - reach);
	return {
		x,
		y,
		width: Math.min(width, hole.x + hole.width + reach) - x,
		height: Math.min(height, hole.y + hole.height + reach) - y,
	};
};

const worthHalving = (picture: Picture): boolean => {
	const box = boxOf(picture.hole, picture.width, picture.height);
	const widest = box === undefined ? 0 : Math.max(box.width, box.height);
	return (
		widest > INPAINT_TUNING.coarsestHole &&
		Math.min(picture.width, picture.height) >= 2 * INPAINT_TUNING.smallestSide
	);
};

const pyramidOf = (picture: Picture, radius: number): readonly Level[] => {
	const level = levelOf(picture, radius);
	if (!worthHalving(picture)) return [level];
	const above = halved(picture);
	if (!hasSource(above, radius)) return [level];
	return [level, ...pyramidOf(above, radius)];
};

type Step = (state: number) => number;

const round = (level: Level): readonly Step[] => [
	(state) => {
		measureMatches(level);
		return state;
	},
	...Array.from(
		{ length: INPAINT_TUNING.passes },
		(_, pass): Step =>
			(state) =>
				matchPass(level, pass % 2 === 1, state)
	),
	(state) => {
		vote(level);
		return state;
	},
];

const roundsAt = (index: number, count: number): number => {
	if (index === count - 1) return INPAINT_TUNING.rounds.coarsest;
	return index === 0 ? INPAINT_TUNING.rounds.finest : INPAINT_TUNING.rounds.between;
};

const stepsAt = (pyramid: readonly Level[], index: number): readonly Step[] => {
	const level = pyramid[index];
	if (level === undefined) return [];
	const coarser = pyramid[index + 1];
	const start: readonly Step[] =
		coarser === undefined
			? [(state) => matchAtRandom(level, fillFromEdge(level, state))]
			: [
					(state) => matchFromCoarser(coarser, level, state),
					(state) => {
						measureMatches(level);
						vote(level);
						return index === 0
							? state
							: fillFromEdge(level, state, INPAINT_TUNING.guide);
					},
				];
	const rounds = Array.from({ length: roundsAt(index, pyramid.length) }, () => round(level));
	return [...start, ...rounds.flat()];
};

const fillable = (mask: Uint8Array): boolean =>
	mask.includes(0) && mask.some((value) => value !== 0);

/**
 * The picture with the pixels under `mask` (not 0) made again from the rest;
 * `inpaint` in `./index.ts` says the rest. `checkpoint` is awaited between
 * steps: a page yields there, and gives up by rejecting, and a worker passes
 * one that does nothing.
 */
export const inpaintPixels = async (
	image: Pixels,
	mask: Uint8Array,
	checkpoint: () => Promise<void>
): Promise<Uint8ClampedArray<ArrayBuffer>> => {
	const out = new Uint8ClampedArray(image.data);
	const hole = fillable(mask) ? boxOf(mask, image.width, image.height) : undefined;
	if (hole === undefined) return out;
	const band = bandAround(hole, image.width, image.height);
	const finest = cropOf(image, mask, band);
	const pyramid = pyramidOf(finest, radiusFor(finest, INPAINT_TUNING.patchRadius));
	const steps = pyramid.flatMap((_, index) => stepsAt(pyramid, pyramid.length - 1 - index));
	await steps.reduce(
		(done, step) => done.then((state) => checkpoint().then(() => step(state))),
		Promise.resolve<number>(INPAINT_TUNING.seed)
	);
	const level = pyramid[0];
	if (level !== undefined) writeHole(out, image.width, level, band);
	return out;
};

/** What the page posts to the worker: the picture and the mask, their buffers transferred. */
export interface InpaintRequest {
	readonly width: number;
	readonly height: number;
	readonly data: ArrayBuffer;
	readonly mask: ArrayBuffer;
}

/** What the worker posts back: the whole picture filled, its buffer transferred, or why it could not be. */
export type InpaintReply = Readonly<{ data: ArrayBuffer }> | Readonly<{ error: string }>;

/** The worker's answer to a request: the fill run straight through, with nothing to yield to. */
export const answer = (request: InpaintRequest): Promise<InpaintReply> =>
	inpaintPixels(
		{
			width: request.width,
			height: request.height,
			data: new Uint8ClampedArray(request.data),
		},
		new Uint8Array(request.mask),
		() => Promise.resolve()
	).then(
		(data): InpaintReply => ({ data: data.buffer }),
		(error: unknown): InpaintReply => ({
			error: error instanceof Error ? error.message : String(error),
		})
	);
