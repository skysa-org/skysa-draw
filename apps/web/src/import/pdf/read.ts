import { RASTER_MAX_SIDE } from '@skysa/draw-core';
import { cell } from '@skysa/storage';
import {
	AnnotationMode,
	getDocument,
	ImageKind,
	OPS,
	type PDFDocumentProxy,
	type PDFPageProxy,
	type PDFWorker,
} from 'pdfjs-dist/legacy/build/pdf.mjs';

import { type ImportInput, ImportRefused, startsWith } from '../formats.js';
import type { ImportedDrawing, ImportedDrawings, ImportedLayer, ImportLoss } from '../layers.js';
import { type ContentGroup, type Operators, textFilters } from './marked.js';
import { MESH_LIMITS, meshPainting } from './mesh.js';
import { type Matrix, PAGE_LIMITS, pageContent, type PageRun } from './page.js';
import { asMatrix, shadingIdOf, shadingOf } from './svg.js';
import { fontCharsOf, type PdfFont, writesOutlines } from './text.js';
import { type Cells, cellsOf } from './tiling.js';
import type { MeshPicture } from './walk.js';

/**
 * An Illustrator file read through pdf.js (§7, "Import"). Since Illustrator 9
 * an `.ai` is a PDF, and saved with "Create PDF Compatible File", as it is by
 * default, each of its pages is an artboard as any PDF reader draws it; the
 * rest, Illustrator's own data, is private and undocumented. So each page is
 * read into an operator list and written as layers (`pageContent`), a
 * drawing of each artboard: each
 * Illustrator layer, an optional content group, a layer of its own, its paths,
 * pictures and masks as SVG, its text as its glyphs' outlines, which pdf.js
 * reads from the fonts the file embeds; text in a font it has none for is
 * painted as a picture above them. A mesh or function shading is painted as
 * a picture where it sits (`mesh.ts`).
 *
 * What is drawn on a canvas, the pictures pdf.js decodes and the text it
 * paints, is the platform's (`PdfPlatform`), so that the rest runs where
 * there is no canvas, as the tests do.
 */

/**
 * A picture as pdf.js hands it over: its pixels (`ImageKind`) or a bitmap. A
 * stencil's are one bit a pixel, rows whole bytes, clear where it paints, or
 * a bitmap opaque where it paints.
 */
export type PdfImage = Readonly<{
	width: number;
	height: number;
	kind?: number;
	data?: Uint8Array | Uint8ClampedArray;
	bitmap?: ImageBitmap;
	/** A picture used as a stencil, to be encoded white where it paints and clear where it does not. */
	stencil?: true;
}>;

export type PdfPlatform = Readonly<{
	/**
	 * pdf.js's worker, served from the app's own origin, and how to end it;
	 * pdf.js runs one of its own on this thread where there is none (Node).
	 */
	worker?: () => Readonly<{ worker: PDFWorker; end: () => void }>;
	/** A picture as a `data:` URL, or `undefined` where it cannot be made one. */
	encodeImage: (image: PdfImage) => Promise<string | undefined>;
	/**
	 * The page painted at `scale` pixels a point, onto nothing, with only the
	 * operators `filter` lets through, as a PNG `data:` URL.
	 */
	paintPage: (
		page: PDFPageProxy,
		options: Readonly<{
			scale: number;
			filter: (index: number, operators: Operators) => boolean;
			optionalContent: OptionalContentConfig;
		}>
	) => Promise<string | undefined>;
}>;

type OptionalContentConfig = Awaited<ReturnType<PDFDocumentProxy['getOptionalContentConfig']>>;

const encoder = new TextEncoder();
const PDF = [...encoder.encode('%PDF-')];
const POSTSCRIPT = [...encoder.encode('%!PS')];

/**
 * What Illustrator writes on the one page of a file saved without PDF
 * content, which is all a PDF reader can show of it: the artwork is only in
 * Illustrator's private data.
 */
const NO_PDF_CONTENT = /saved without PDF content/i;

/**
 * How long, and how much, a read may take before the file is refused as too
 * large. A deadline for the whole read, past which pdf.js is stopped: an
 * Illustrator file of hundreds of megabytes reads in seconds, and one that
 * takes minutes is built to. A wait for each object pdf.js sends after the
 * operator list, a picture decoded or a shading: long enough for a large
 * photo decoded off the page's thread. The pictures, encoded one at a time,
 * each a canvas of its own: a thousand is past any artwork. And the most
 * pixels a picture may have, 2^25, a 7,000 × 4,700 photo, past which it is
 * left out and said to be, as a phone could not hold it as a canvas. That
 * one is ours and not pdf.js's `maxImageSize`, which would leave such a
 * picture out of the operator list without a word, so nothing could say so.
 * The deadline is the first artboard's; the others are read while it has not
 * passed, and those it passes are left out and said to be, as are those past
 * a thousand, the most Illustrator makes, and those past the markup one page
 * may have (`PAGE_LIMITS.markup`), for all of them together.
 */
const READ_LIMITS = {
	deadline: 120_000,
	objectWait: 20_000,
	pictures: 1_000,
	picturePixels: 2 ** 25,
	pages: 1_000,
} as const;

type Limits = Readonly<{ deadline: number; objectWait: number }>;

/** A read under way: its limits, and the signal that it has been given up, past its deadline. */
type Reading = Limits & Readonly<{ stop: AbortSignal }>;

/** Goes no further once the read has been given up: nothing is waited for, painted or walked for a refusal already made. */
const goOn = (reading: Reading): void => {
	if (reading.stop.aborted) throw new ImportRefused('too-large');
};

/** Settles at the event loop's next turn, past what is waiting: a timer, the read's deadline among them, and the tab's own work. */
const nextTurn = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

const isImage = (value: unknown): value is PdfImage =>
	typeof value === 'object' &&
	value !== null &&
	typeof (value as Readonly<{ width?: unknown }>).width === 'number' &&
	typeof (value as Readonly<{ height?: unknown }>).height === 'number';

/** A store of pdf.js's objects (`PDFObjects`), as far as it is read here. */
export type ObjectStore = Readonly<{
	get: (
		id: string,
		callback: (data: unknown) => void,
		failed: (reason: unknown) => void
	) => unknown;
}>;

/**
 * An object pdf.js sends for the page, once it has come: the operator list
 * names it before its data arrives, a picture's decoded on pdf.js's own time.
 * `undefined` where it fails, comes as nothing, has not come in `wait`, or
 * the read is given up (`stop`), at once.
 */
export const objectWhenSent = (
	store: ObjectStore,
	id: string,
	wait: number,
	stop?: AbortSignal
): Promise<unknown> =>
	new Promise((resolve) => {
		if (stop?.aborted === true) {
			resolve(undefined);
			return;
		}
		const settle = (value: unknown): void => {
			clearTimeout(timer);
			stop?.removeEventListener('abort', given);
			resolve(value ?? undefined);
		};
		const given = (): void => settle(undefined);
		const timer = setTimeout(given, wait);
		stop?.addEventListener('abort', given, { once: true });
		try {
			store.get(id, settle, () => settle(undefined));
		} catch {
			settle(undefined);
		}
	});

/** The page's own store of objects, or the document's for one it shares (`g_…`). */
const storeOf = (page: PDFPageProxy, id: string): ObjectStore =>
	id.startsWith('g_') ? page.commonObjs : page.objs;

/** An operator, its arguments, and the key a picture in the content itself is known by there. */
type Operation = Readonly<{ fn: number; args: readonly unknown[]; inline: string }>;

const listed = (operators: Operators, prefix: string): readonly Operation[] =>
	operators.fnArray.map((fn, index) => {
		const args: unknown = operators.argsArray[index];
		return { fn, args: Array.isArray(args) ? args : [], inline: `inline:${prefix}${index}` };
	});

/**
 * Every argument list in the operator list, with its operator, and then
 * every one in its patterns' cells (`cellsOf`), each cell once, a picture in
 * a cell's content known by its cell's number as the walk knows it.
 */
const operations = (operators: Operators, cells: Cells): readonly Operation[] => [
	...listed(operators, ''),
	...[...cells.byKey.values()].flatMap((cell) => listed(cell.operators, `c${cell.number}:`)),
];

/** Each of `items` made into a value in turn, one finished before the next is begun, and none once the read is given up. */
const inTurn = <T, U>(
	reading: Reading,
	items: readonly T[],
	make: (item: T) => Promise<U>
): Promise<readonly U[]> =>
	items.reduce<Promise<readonly U[]>>(async (sofar, item) => {
		const made = await sofar;
		goOn(reading);
		return [...made, await make(item)];
	}, Promise.resolve([]));

/** A picture no larger than a phone can hold as a canvas (`READ_LIMITS.picturePixels`). */
const isHoldable = (image: PdfImage): boolean =>
	image.width * image.height <= READ_LIMITS.picturePixels;

/** The object ids of the stencils an operator paints. */
const stencilIds = (fn: number, args: readonly unknown[]): readonly string[] => {
	const dataOf = (value: unknown): readonly string[] => {
		const data: unknown =
			typeof value === 'object' && value !== null
				? (value as Readonly<{ data?: unknown }>).data
				: undefined;
		return typeof data === 'string' ? [data] : [];
	};
	if (fn === OPS.paintImageMaskXObject || fn === OPS.paintImageMaskXObjectRepeat) {
		return dataOf(args[0]);
	}
	if (fn === OPS.paintImageMaskXObjectGroup && Array.isArray(args[0])) {
		return (args[0] as readonly unknown[]).flatMap(dataOf);
	}
	return [];
};

/** The pictures the page paints, as `data:` URLs, by object id or `inline:<index>`, each read and encoded in turn. */
const imagesOf = async (
	page: PDFPageProxy,
	listed: readonly Operation[],
	platform: PdfPlatform,
	reading: Reading
): Promise<ReadonlyMap<string, string>> => {
	const wanted = listed.flatMap(({ fn, args, inline }) => {
		if (fn === OPS.paintImageXObject && typeof args[0] === 'string') {
			const id = args[0];
			return [
				{
					key: id,
					image: () =>
						objectWhenSent(storeOf(page, id), id, reading.objectWait, reading.stop),
				},
			];
		}
		if (fn === OPS.paintInlineImageXObject) {
			return [{ key: inline, image: () => Promise.resolve(args[0]) }];
		}
		return stencilIds(fn, args).map((id) => ({
			key: id,
			image: async () => {
				const image = await objectWhenSent(
					storeOf(page, id),
					id,
					reading.objectWait,
					reading.stop
				);
				return isImage(image) ? { ...image, stencil: true as const } : undefined;
			},
		}));
	});
	const unique = [...new Map(wanted.map((each) => [each.key, each.image])).entries()];
	if (unique.length > READ_LIMITS.pictures) throw new ImportRefused('too-large');
	const encoded = await inTurn(reading, unique, async ([key, read]) => {
		const image = await read();
		goOn(reading);
		const href =
			isImage(image) && isHoldable(image)
				? await platform.encodeImage(image).catch(() => undefined)
				: undefined;
		return [key, href] as const;
	});
	return new Map(
		encoded.flatMap(([key, href]) => (href === undefined ? [] : [[key, href] as const]))
	);
};

/**
 * The shadings the page paints with, by object id, in the order the page
 * first paints with each, and then those only its patterns' cells paint
 * with: the page's own are known by that order (`marked.ts`).
 */
const shadingsOf = async (
	page: PDFPageProxy,
	listed: readonly Operation[],
	reading: Reading
): Promise<ReadonlyMap<string, unknown>> => {
	const ids = listed.flatMap(({ fn, args }) => {
		const id = shadingIdOf(fn, args);
		return id === undefined ? [] : [id];
	});
	const read = await inTurn(reading, [...new Set(ids)], async (id) => {
		const shading = await objectWhenSent(
			storeOf(page, id),
			id,
			reading.objectWait,
			reading.stop
		);
		return [id, shading] as const;
	});
	return new Map(read);
};

/**
 * The meshes and function shadings among the page's shadings, each painted
 * as a picture (`meshPainting`) a batch of triangles a turn, and encoded as
 * one is, in turn, by object id. One that cannot be, or would take the
 * page's meshes past what they may cost (`MESH_LIMITS.work`), is not there,
 * and the walk says it was left out.
 */
const meshesOf = async (
	shadings: ReadonlyMap<string, unknown>,
	platform: PdfPlatform,
	reading: Reading
): Promise<ReadonlyMap<string, MeshPicture>> => {
	const left = cell<number>(MESH_LIMITS.work);
	const painted = await inTurn(reading, [...shadings], async ([id, shading]) => {
		const painting = shadingOf(shading) === undefined ? meshPainting(shading) : undefined;
		if (painting === undefined || painting.work > left.current) return [];
		left.current -= painting.work;
		await inTurn(reading, painting.batches, async (batch) => {
			await nextTurn();
			goOn(reading);
			painting.paint(batch);
		});
		const { width, height, data, box } = painting.pixels;
		const href = await platform
			.encodeImage({ width, height, kind: ImageKind.RGBA_32BPP, data })
			.catch(() => undefined);
		return href === undefined ? [] : [[id, { href, box }] as const];
	});
	return new Map(painted.flat());
};

/** A glyph's outline, as pdf.js sends it: its path codes, under `path`. */
const outlineOf = (value: unknown): ArrayLike<number> | undefined => {
	const path: unknown =
		typeof value === 'object' && value !== null
			? (value as Readonly<{ path?: unknown }>).path
			: undefined;
	return ArrayBuffer.isView(path) && !(path instanceof DataView)
		? (path as unknown as ArrayLike<number>)
		: undefined;
};

/**
 * The fonts the page's text is shown in, by pdf.js's name for each, with
 * their glyphs' outlines where pdf.js has them: for a font the file embeds,
 * read with `disableFontFace`, it sends each glyph shown as a path of its own
 * (`<font>_path_<character>`) before the operator list, and none for a Type 3
 * font, one not embedded, or one it could not read.
 */
const fontsOf = async (
	page: PDFPageProxy,
	listed: readonly Operation[],
	reading: Reading
): Promise<ReadonlyMap<string, PdfFont>> => {
	const names = listed.flatMap(({ fn, args }) => {
		if (fn === OPS.setFont) return typeof args[0] === 'string' ? [args[0]] : [];
		if (fn !== OPS.setGState || !Array.isArray(args[0])) return [];
		return (args[0] as readonly unknown[]).flatMap((state) =>
			Array.isArray(state) &&
			state[0] === 'Font' &&
			Array.isArray(state[1]) &&
			typeof state[1][0] === 'string'
				? [state[1][0]]
				: []
		);
	});
	const characters = [
		...new Set(
			listed.flatMap(({ fn, args }) => (fn === OPS.showText ? fontCharsOf(args) : []))
		),
	];
	const read = await inTurn(reading, [...new Set(names)], async (name) => {
		const font = await objectWhenSent(page.commonObjs, name, reading.objectWait, reading.stop);
		if (typeof font !== 'object' || font === null) return [];
		const { fontMatrix, vertical, isType3Font, missingFile, isInvalidPDFjsFont } =
			font as Readonly<Record<string, unknown>>;
		const outlined =
			isType3Font !== true && missingFile !== true && isInvalidPDFjsFont !== true;
		const outlines = outlined
			? new Map(
					characters.flatMap((character) => {
						const id = `${name}_path_${character}`;
						const outline = page.commonObjs.has(id)
							? outlineOf(page.commonObjs.get(id))
							: undefined;
						return outline === undefined ? [] : [[character, outline] as const];
					})
				)
			: undefined;
		const described: PdfFont = {
			matrix: asMatrix(fontMatrix) ?? [0.001, 0, 0, 0.001, 0, 0],
			vertical: vertical === true,
			...(outlines === undefined ? {} : { outlines }),
		};
		return [[name, described] as const];
	});
	return new Map(read.flat());
};

/** The document's optional content groups, Illustrator's layers, by id. */
const groupsOf = (config: OptionalContentConfig): ReadonlyMap<string, ContentGroup> =>
	new Map(
		[...config].flatMap(([id, group]: readonly [unknown, unknown]) => {
			if (typeof id !== 'string' || typeof group !== 'object' || group === null) return [];
			const { name, visible } = group as Readonly<{ name?: unknown; visible?: unknown }>;
			return [
				[
					id,
					{ name: typeof name === 'string' ? name : '', visible: visible !== false },
				] as const,
			];
		})
	);

/** The title the document's information gives, where it gives one. */
const titleOf = async (document: PDFDocumentProxy): Promise<string | undefined> => {
	const { info } = await document.getMetadata().catch(() => ({ info: {} }));
	const title = (info as Readonly<{ Title?: unknown }>).Title;
	return typeof title === 'string' && title.trim() !== '' ? title.trim() : undefined;
};

const isSavedWithoutPdfContent = async (page: PDFPageProxy): Promise<boolean> => {
	const content = await page.getTextContent().catch(() => ({ items: [] }));
	const text = content.items
		.map((item) => ('str' in item ? item.str : ''))
		.join(' ')
		.replace(/\s+/g, ' ');
	return NO_PDF_CONTENT.test(text);
};

/** A run's layers: its shapes, and its text painted above them, in a group of its name where it has both. */
const layersOf = (
	run: PageRun,
	textHref: string | undefined,
	size: Size
): readonly ImportedLayer[] => {
	const look = {
		...(run.name === undefined ? {} : { name: run.name }),
		...(run.hidden === true ? { hidden: true } : {}),
	};
	const text: ImportedLayer | undefined =
		textHref === undefined
			? undefined
			: { kind: 'raster', image: { href: textHref, x: 0, y: 0, ...size } };
	const shapes: ImportedLayer | undefined =
		run.body === '' ? undefined : { kind: 'vector', body: run.body };
	if (shapes !== undefined && text !== undefined) {
		return run.name === undefined
			? [
					{ ...shapes, ...look },
					{ ...text, ...look },
				]
			: [{ kind: 'group', ...look, children: [shapes, text] }];
	}
	const only = shapes ?? text;
	return only === undefined ? [] : [{ ...only, ...look }];
};

type Size = Readonly<{ width: number; height: number }>;

/** What a document's pages share: its layers, as they show before any is painted, and its title. */
type Shared = Readonly<{ groups: ReadonlyMap<string, ContentGroup>; title: string | undefined }>;

/** A page read: its drawing, and how many characters its markup and pictures are. */
type PageRead = Readonly<{ drawing: ImportedDrawing; written: number }>;

const readPage = async (
	document: PDFDocumentProxy,
	number: number,
	{ groups, title }: Shared,
	platform: PdfPlatform,
	reading: Reading
): Promise<PageRead> => {
	const page = await document.getPage(number);
	const viewport = page.getViewport({ scale: 1 });
	const size: Size = { width: viewport.width, height: viewport.height };
	const operators = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
	// Before a picture is waited for: `pageContent` would refuse it anyway.
	if (operators.fnArray.length > PAGE_LIMITS.operators) throw new ImportRefused('too-large');
	// Its own, for its text painted with every group shown.
	const optionalContent = await document.getOptionalContentConfig();
	// Found once, for what the reader reads and the walk alike.
	const cells = cellsOf(operators, PAGE_LIMITS.operators - operators.fnArray.length);
	const listed = operations(operators, cells);
	const images = await imagesOf(page, listed, platform, reading);
	const shadings = await shadingsOf(page, listed, reading);
	const meshes = await meshesOf(shadings, platform, reading);
	const fonts = await fontsOf(page, listed, reading);
	goOn(reading);
	const content = pageContent(operators, viewport.transform as unknown as Matrix, size, {
		images,
		shadings,
		meshes,
		groups,
		fonts,
		cells,
	});
	const hasText = content.runs.some((run) => run.text === true);
	if (!content.shapes && content.textShown && (await isSavedWithoutPdfContent(page))) {
		throw new ImportRefused('unsupported-version');
	}
	// Every group shown while the text is painted: a hidden layer's text is
	// painted too, and the layer is hidden.
	[...groups.keys()].forEach((id) => optionalContent.setVisibility(id, true));
	// One pixel a point, as a raster layer has one a user unit (§3, "Layers").
	const scale = Math.min(1, RASTER_MAX_SIDE / Math.max(size.width, size.height));
	// Which run each operator is in, read from the list pdf.js paints from,
	// which is not the one the runs were read from (`marked.ts`).
	// The list painted from is parsed again, and pdf.js names its shadings
	// afresh: the filter knows each by the order the page first paints with
	// it, which is the same in both lists (`marked.ts`).
	const shadingsInOrder = new Map(
		[...shadings.values()].map((shading, at) => [String(at), shading] as const)
	);
	const textOf = textFilters(groups, (text, paints, args) =>
		writesOutlines({ fonts, shadings: shadingsInOrder }, text, paints, args)
	);
	// In turn: each a canvas the page's size.
	const texts = await inTurn(reading, content.runs, (run) =>
		run.text === true
			? platform
					.paintPage(page, { scale, filter: textOf(run.ordinal), optionalContent })
					.catch(() => undefined)
			: Promise.resolve(undefined)
	);
	const textDropped = content.runs.some(
		(run, at) => run.text === true && texts[at] === undefined
	);
	const layers = content.runs.flatMap((run, at) => layersOf(run, texts[at], size));
	const lost: readonly ImportLoss[] = [
		...(textDropped || content.textDropped ? (['textDropped'] as const) : []),
		...(hasText && content.runs.some((_, at) => texts[at] !== undefined)
			? (['textRasterized'] as const)
			: []),
		...(content.textOutlined ? (['textOutlined'] as const) : []),
		...(content.picturesDropped ? (['picturesDropped'] as const) : []),
		...(content.effectsDropped ? (['effectsDropped'] as const) : []),
	];
	const written =
		content.runs.reduce((sum, run) => sum + run.body.length, 0) +
		texts.reduce((sum, href) => sum + (href?.length ?? 0), 0);
	return {
		drawing: {
			size,
			layers,
			...(title === undefined ? {} : { title }),
			...(lost.length === 0 ? {} : { lost }),
		},
		written,
	};
};

/** The pages after the first read so far, how many characters they hold with the first, and whether any was left out. */
type Further = Readonly<{
	drawings: readonly ImportedDrawing[];
	written: number;
	dropped: boolean;
}>;

/**
 * The pages after the first, each a drawing of its own, read in turn while
 * the read has not been given up (`given`, past the deadline) and their
 * markup, with what is read before them, is within `PAGE_LIMITS.markup`. A
 * page that cannot be read, or would pass either, is left out, and so is
 * each after one the deadline passes.
 */
const furtherPages = (
	document: PDFDocumentProxy,
	shared: Shared,
	platform: PdfPlatform,
	reading: Reading,
	given: Promise<undefined>,
	first: number
): Promise<Further> => {
	const count = Math.min(document.numPages, READ_LIMITS.pages);
	const numbers = Array.from({ length: Math.max(0, count - 1) }, (_, at) => at + 2);
	return numbers.reduce<Promise<Further>>(
		async (sofar, number) => {
			const read = await sofar;
			if (reading.stop.aborted) return { ...read, dropped: true };
			const page = await Promise.race([
				readPage(document, number, shared, platform, reading).catch(() => undefined),
				given,
			]);
			if (page === undefined || read.written + page.written > PAGE_LIMITS.markup) {
				return { ...read, dropped: true };
			}
			const drawing: ImportedDrawing = { ...page.drawing, artboard: { number } };
			return {
				drawings: [...read.drawings, drawing],
				written: read.written + page.written,
				dropped: read.dropped,
			};
		},
		Promise.resolve({
			drawings: [],
			written: first,
			dropped: document.numPages > READ_LIMITS.pages,
		})
	);
};

const readWith = async (
	bytes: Uint8Array,
	platform: PdfPlatform,
	worker: PDFWorker | undefined,
	limits: Limits
): Promise<ImportedDrawing | ImportedDrawings> => {
	const stop = new AbortController();
	// Settles, as nothing, once the read is given up past its deadline.
	const given = new Promise<undefined>((resolve) => {
		stop.signal.addEventListener('abort', () => resolve(undefined), { once: true });
	});
	const timer = setTimeout(() => stop.abort(), limits.deadline);
	const task = getDocument({
		...(worker === undefined ? {} : { worker }),
		// pdf.js takes the buffer it is handed to its worker.
		data: bytes.slice(),
		// WebAssembly is compiled code the page's policy does not let in
		// (`script-src 'self'`): pdf.js decodes in JavaScript instead.
		useWasm: false,
		// A glyph's outline is sent as a path, rather than its font loaded
		// into the page: the text is written as outlines (`fontsOf`).
		disableFontFace: true,
		verbosity: 0,
	});
	const reading: Reading = { ...limits, stop: stop.signal };
	/** `work`, or a refusal as too large once the deadline has passed without it. */
	const inTime = async <T>(work: Promise<T>): Promise<T> => {
		const done = await Promise.race([work.then((value) => ({ value })), given]);
		if (done === undefined) throw new ImportRefused('too-large');
		return done.value;
	};
	try {
		const document = await inTime(
			task.promise.catch(() => {
				throw new ImportRefused('unreadable');
			})
		);
		const shared: Shared = {
			groups: groupsOf(await inTime(document.getOptionalContentConfig())),
			title: await inTime(titleOf(document)),
		};
		const first = await inTime(readPage(document, 1, shared, platform, reading));
		if (document.numPages === 1) return first.drawing;
		const further = await furtherPages(
			document,
			shared,
			platform,
			reading,
			given,
			first.written
		);
		const lost = [
			...(first.drawing.lost ?? []),
			...(further.dropped ? (['pagesDropped'] as const) : []),
		];
		const opened: ImportedDrawing = {
			...first.drawing,
			artboard: { number: 1 },
			...(lost.length === 0 ? {} : { lost }),
		};
		return { drawings: [opened, ...further.drawings] };
	} finally {
		clearTimeout(timer);
		// Stops what the read is still doing, past the deadline too: its
		// waits end, and it walks and paints nothing more; and pdf.js stops.
		stop.abort();
		await task.destroy();
	}
};

/**
 * The drawing an Illustrator file's page is, or the drawings its pages are,
 * one an artboard, where it has more than one. Refuses one from before
 * Illustrator 9, which is PostScript, or one saved without PDF content, as a
 * version the app cannot read; one past the limits (`READ_LIMITS`,
 * `PAGE_LIMITS`) as too large; and anything pdf.js cannot open as unreadable.
 */
export const readIllustrator = async (
	input: ImportInput,
	platform: PdfPlatform,
	/** `READ_LIMITS`' times, but in a test. */
	limits: Limits = READ_LIMITS
): Promise<ImportedDrawing | ImportedDrawings> => {
	if (startsWith(input.bytes, POSTSCRIPT)) throw new ImportRefused('unsupported-version');
	if (!startsWith(input.bytes, PDF)) throw new ImportRefused('unreadable');
	const started = platform.worker?.();
	try {
		return await readWith(input.bytes, platform, started?.worker, limits);
	} finally {
		started?.end();
	}
};
