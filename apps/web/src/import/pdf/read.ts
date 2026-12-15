import { RASTER_MAX_SIDE } from '@skysa/draw-core';
import {
	AnnotationMode,
	getDocument,
	OPS,
	type PDFDocumentProxy,
	type PDFPageProxy,
	type PDFWorker,
} from 'pdfjs-dist/legacy/build/pdf.mjs';

import { type ImportInput, ImportRefused, startsWith } from '../formats.js';
import type { ImportedDrawing, ImportedLayer, ImportLoss } from '../layers.js';
import {
	type ContentGroup,
	type Matrix,
	type Operators,
	pageContent,
	type PageRun,
	paintsTextOf,
} from './page.js';

/**
 * An Illustrator file read through pdf.js (§7, "Import"). Since Illustrator 9
 * an `.ai` is a PDF, and saved with "Create PDF Compatible File", as it is by
 * default, its first page is the artwork as any PDF reader draws it; the rest,
 * Illustrator's own data, is private and undocumented. So the first page is
 * read into an operator list and written as layers (`pageContent`): each
 * Illustrator layer, an optional content group, a layer of its own, its paths
 * and pictures as SVG, its text painted as a picture above them. Pages past
 * the first, other artboards, are left out and said to be.
 *
 * What is drawn on a canvas, the pictures pdf.js decodes and the text it
 * paints, is the platform's (`PdfPlatform`), so that the rest runs where
 * there is no canvas, as the tests do.
 */

/** A picture as pdf.js hands it over: its pixels (`ImageKind`) or a bitmap. */
export type PdfImage = Readonly<{
	width: number;
	height: number;
	kind?: number;
	data?: Uint8Array | Uint8ClampedArray;
	bitmap?: ImageBitmap;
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

const isImage = (value: unknown): value is PdfImage =>
	typeof value === 'object' &&
	value !== null &&
	typeof (value as Readonly<{ width?: unknown }>).width === 'number' &&
	typeof (value as Readonly<{ height?: unknown }>).height === 'number';

/** An object pdf.js has resolved for the page, from its own store or the document's (`g_…`). */
const objectOf = (page: PDFPageProxy, id: string): unknown => {
	try {
		const store = id.startsWith('g_') ? page.commonObjs : page.objs;
		return store.has(id) ? (store.get(id) as unknown) : undefined;
	} catch {
		return undefined;
	}
};

/** Every argument list in the operator list, with its operator and where it is. */
const operations = (
	operators: Operators
): readonly Readonly<{ fn: number; args: readonly unknown[]; index: number }>[] =>
	operators.fnArray.map((fn, index) => {
		const args: unknown = operators.argsArray[index];
		return { fn, args: Array.isArray(args) ? args : [], index };
	});

/** The pictures the page paints, as `data:` URLs, by object id or `inline:<index>`. */
const imagesOf = async (
	page: PDFPageProxy,
	operators: Operators,
	platform: PdfPlatform
): Promise<ReadonlyMap<string, string>> => {
	const wanted = operations(operators).flatMap(({ fn, args, index }) => {
		if (fn === OPS.paintImageXObject && typeof args[0] === 'string') {
			return [{ key: args[0], image: objectOf(page, args[0]) }];
		}
		if (fn === OPS.paintInlineImageXObject) return [{ key: `inline:${index}`, image: args[0] }];
		return [];
	});
	const unique = [...new Map(wanted.map((each) => [each.key, each.image])).entries()];
	const encoded = await Promise.all(
		unique.map(async ([key, image]) =>
			isImage(image)
				? ([key, await platform.encodeImage(image).catch(() => undefined)] as const)
				: ([key, undefined] as const)
		)
	);
	return new Map(
		encoded.flatMap(([key, href]) => (href === undefined ? [] : [[key, href] as const]))
	);
};

/** The shadings the page paints with, by object id. */
const shadingsOf = (page: PDFPageProxy, operators: Operators): ReadonlyMap<string, unknown> =>
	new Map(
		operations(operators).flatMap(({ fn, args }) => {
			const id =
				fn === OPS.shadingFill
					? args[0]
					: (fn === OPS.setFillColorN || fn === OPS.setStrokeColorN) &&
						  args[0] === 'Shading'
						? args[1]
						: undefined;
			return typeof id === 'string' ? [[id, objectOf(page, id)] as const] : [];
		})
	);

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

const readPage = async (
	document: PDFDocumentProxy,
	platform: PdfPlatform
): Promise<ImportedDrawing> => {
	const page = await document.getPage(1);
	const viewport = page.getViewport({ scale: 1 });
	const size: Size = { width: viewport.width, height: viewport.height };
	const operators = await page.getOperatorList({ annotationMode: AnnotationMode.DISABLE });
	const optionalContent = await document.getOptionalContentConfig();
	const groups = groupsOf(optionalContent);
	const content = pageContent(operators, viewport.transform as unknown as Matrix, size, {
		images: await imagesOf(page, operators, platform),
		shadings: shadingsOf(page, operators),
		groups,
	});
	const hasText = content.runs.some((run) => run.text !== undefined);
	const hasShapes = content.runs.some((run) => run.body !== '');
	if (!hasShapes && hasText && (await isSavedWithoutPdfContent(page))) {
		throw new ImportRefused('unsupported-version');
	}
	// Every group shown while the text is painted: a hidden layer's text is
	// painted too, and the layer is hidden.
	[...groups.keys()].forEach((id) => optionalContent.setVisibility(id, true));
	// One pixel a point, as a raster layer has one a user unit (§3, "Layers").
	const scale = Math.min(1, RASTER_MAX_SIDE / Math.max(size.width, size.height));
	const texts = await Promise.all(
		content.runs.map((run) =>
			run.text === undefined
				? Promise.resolve(undefined)
				: platform
						.paintPage(page, { scale, filter: paintsTextOf(run.text), optionalContent })
						.catch(() => undefined)
		)
	);
	const layers = content.runs.flatMap((run, at) => layersOf(run, texts[at], size));
	const lost: readonly ImportLoss[] = [
		...(hasText ? (['textRasterized'] as const) : []),
		...(content.effectsDropped ? (['effectsDropped'] as const) : []),
		...(document.numPages > 1 ? (['pagesDropped'] as const) : []),
	];
	const title = await titleOf(document);
	return {
		size,
		layers,
		...(title === undefined ? {} : { title }),
		...(lost.length === 0 ? {} : { lost }),
	};
};

const readWith = async (
	bytes: Uint8Array,
	platform: PdfPlatform,
	worker: PDFWorker | undefined
): Promise<ImportedDrawing> => {
	const task = getDocument({
		...(worker === undefined ? {} : { worker }),
		// pdf.js takes the buffer it is handed to its worker.
		data: bytes.slice(),
		// WebAssembly is compiled code the page's policy does not let in
		// (`script-src 'self'`): pdf.js decodes in JavaScript instead.
		useWasm: false,
		verbosity: 0,
	});
	try {
		const document = await task.promise.catch(() => {
			throw new ImportRefused('unreadable');
		});
		return await readPage(document, platform);
	} finally {
		await task.destroy();
	}
};

/**
 * The drawing an Illustrator file's first page is. Refuses one from before
 * Illustrator 9, which is PostScript, or one saved without PDF content, as a
 * version the app cannot read; and anything pdf.js cannot open as unreadable.
 */
export const readIllustrator = async (
	input: ImportInput,
	platform: PdfPlatform
): Promise<ImportedDrawing> => {
	if (startsWith(input.bytes, POSTSCRIPT)) throw new ImportRefused('unsupported-version');
	if (!startsWith(input.bytes, PDF)) throw new ImportRefused('unreadable');
	const started = platform.worker?.();
	try {
		return await readWith(input.bytes, platform, started?.worker);
	} finally {
		started?.end();
	}
};
