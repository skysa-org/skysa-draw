import { DRAWING_EXTENSION } from '@skysa/draw-core';
import {
	ancestorPaths,
	basename,
	cell,
	concatBytes,
	extensionAt,
	normalizePath,
	parentPath,
	ROOT,
} from '@skysa/storage';

import { crc32 } from '../files/crc32.js';
import { download } from '../files/download.js';
import { t } from '../i18n/t.js';
import type { DrawDatabase, DrawingRecord, FileBytesRecord, FileRecord } from './db.js';
import { holdsTextFor } from './detached.js';
import { fileKey, heldBytesAreCurrent } from './files.js';
import { settleEditors } from './heldEdits.js';
import { foldPath } from './naming.js';
import { rowsOf } from './rows.js';
import { isLive } from './rowStates.js';
import type { Unsynced } from './unsynced.js';

type Bytes = Uint8Array<ArrayBuffer>;

export interface ZipFile {
	/**
	 * POSIX, relative, as the provider has it. What is written is `entryName` of
	 * it, which is the same thing for every path the app itself makes.
	 */
	path: string;
	/** A drawing's text, or a file's bytes, which go in exactly as they are. */
	content: string | Bytes;
	/** Epoch milliseconds. Absent is the earliest date the format has, 1980-01-01. */
	modifiedAt?: number;
}

/**
 * A folder, which is a folder on every provider and in the archive.
 *
 * Only one that holds nothing needs an entry of its own: `a/b.svg` makes `a` a
 * folder wherever it is unpacked, and says so without help. An empty folder
 * has no file to say it, and left out, it would be the one thing the user made
 * that the archive does not give back — the folder a push would have made
 * (`mkdir`), missing.
 */
export interface ZipFolder {
	/** POSIX, relative, as the provider has it, with no trailing slash. */
	path: string;
	modifiedAt?: number;
}

/**
 * Why an archive was not written: more entries than the format can count, more
 * bytes than its offsets can reach, or a name longer than a header can say.
 *
 * A `RangeError`, as the refusal always was, for callers that only need to know
 * it failed. `limit` is for the one that has to tell the user which, in words
 * (`downloadProblem`): a download that silently does nothing is the one failure
 * a user cannot tell from a download that has not started yet.
 */
export class ArchiveLimitError extends RangeError {
	override readonly name = 'ArchiveLimitError';

	constructor(
		readonly limit: 'entries' | 'bytes' | 'name',
		message: string
	) {
		super(message);
	}
}

// https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT
const LOCAL_HEADER = 0x04034b50;
const CENTRAL_HEADER = 0x02014b50;
const END_RECORD = 0x06054b50;
const VERSION = 20;
const UTF8_NAMES = 0x0800;
const STORED = 0;
const DIRECTORY = 0x10;
const ZIP64_ENTRIES = 0xffff;
const ZIP64_BYTES = 0xffffffff;
const MAX_NAME_BYTES = 0xffff;

const u16 = (value: number): number[] => [value & 0xff, (value >>> 8) & 0xff];
const u32 = (value: number): number[] => [...u16(value & 0xffff), ...u16(value >>> 16)];

const dosStamp = (modifiedAt: number | undefined): { time: number; date: number } => {
	const at = new Date(modifiedAt ?? 0);
	const year = at.getFullYear();
	if (modifiedAt === undefined || Number.isNaN(year) || year < 1980 || year > 2107) {
		return { time: 0, date: (1 << 5) | 1 };
	}
	return {
		time: (at.getHours() << 11) | (at.getMinutes() << 5) | (at.getSeconds() >>> 1),
		date: ((year - 1980) << 9) | ((at.getMonth() + 1) << 5) | at.getDate(),
	};
};

const unnamed = (): string => `${t('connection.download.unnamedFile')}${DRAWING_EXTENSION}`;

/**
 * The name an entry is written under: the one notion of a file's path that the
 * writer and the collision check below both use. They did not always. Names
 * were compared normalized and written raw, so `a//b.svg` and `a/b.svg` were told
 * apart by the writer, called the same by the check, and whichever it was, the
 * archive said something other than what had been checked.
 *
 * An archive is unpacked by tools this app has never met, onto a disk it knows
 * nothing about, so the name is also made safe to hand to the least careful of
 * them ("zip slip"): relative, with no empty or `.` segment and no `..` — one
 * that would climb out of the root is dropped, which is `normalizePath`'s rule
 * for every path in the app — and with no backslash, which is an ordinary
 * character in a POSIX name and a separator to some Windows extractors, so that
 * `a\..\..\w.svg` is one harmless file here and a climb there. It becomes `_`,
 * before the path is normalized, so nothing it turns into is read as a segment.
 *
 * The spelling is kept: case and normal form are the user's. Only the
 * comparison folds.
 */
export const entryName = (path: string): string => {
	const name = safeName(path);
	return name === '' ? unnamed() : name;
};

const safeName = (path: string): string => normalizePath(path.replace(/\\/g, '_'));

const numbered = (path: string, n: number): string => {
	const name = basename(path);
	const dot = extensionAt(name);
	const [stem, extension] = [name.slice(0, dot), name.slice(dot)];
	const folder = parentPath(path);
	return `${folder === '' ? '' : `${folder}/`}${stem} (${String(n)})${extension}`;
};

const apart = (
	files: readonly ZipFile[],
	folders: readonly ZipFolder[]
): { files: ZipFile[]; folders: ZipFolder[] } => {
	const named = files.map((file) => ({ ...file, path: entryName(file.path) }));
	const empty = emptyFolders(folders, named);
	const taken = new Set(
		[
			...named.flatMap((file) => ancestorPaths(file.path)),
			...empty.flatMap((folder) => [...ancestorPaths(folder.path), folder.path]),
		].map(foldPath)
	);
	const reached = new Map<string, number>();

	const placed = named.map((file) => {
		const folded = foldPath(file.path);
		if (!taken.has(folded)) {
			taken.add(folded);
			return file;
		}
		const n = cell(reached.get(folded) ?? 2);
		// eslint-disable-next-line functional/no-loop-statements -- a folder of names numbered by hand, as importing such an archive leaves, would recurse as deep as it is long
		while (taken.has(foldPath(numbered(file.path, n.current)))) n.current += 1;
		const path = numbered(file.path, n.current);
		reached.set(folded, n.current + 1);
		taken.add(foldPath(path));
		return { ...file, path };
	});
	return { files: placed, folders: empty };
};

const emptyFolders = (folders: readonly ZipFolder[], files: readonly ZipFile[]): ZipFolder[] => {
	const filled = new Set(files.flatMap((file) => ancestorPaths(file.path).map(foldPath)));
	const seen = new Set<string>();
	return folders
		.map((folder) => ({ ...folder, path: safeName(folder.path) }))
		.filter((folder) => {
			const folded = foldPath(folder.path);
			if (folder.path === ROOT || filled.has(folded) || seen.has(folded)) return false;
			seen.add(folded);
			return true;
		});
};

interface Entry {
	local: Bytes[];
	size: number;
	central: Bytes[];
}

const entryFor = (file: ZipFile, offset: number, attributes = 0): Entry => {
	const name = new TextEncoder().encode(file.path);
	if (name.length > MAX_NAME_BYTES) {
		throw new ArchiveLimitError('name', "A drawing's path is too long to archive");
	}
	const data =
		typeof file.content === 'string' ? new TextEncoder().encode(file.content) : file.content;
	const { time, date } = dosStamp(file.modifiedAt);
	const described = [
		...u16(UTF8_NAMES),
		...u16(STORED),
		...u16(time),
		...u16(date),
		...u32(crc32(data)),
		...u32(data.length),
		...u32(data.length),
		...u16(name.length),
		...u16(0),
	];
	const header = Uint8Array.from([...u32(LOCAL_HEADER), ...u16(VERSION), ...described]);
	return {
		local: [header, name, data],
		size: header.length + name.length + data.length,
		central: [
			Uint8Array.from([
				...u32(CENTRAL_HEADER),
				...u16(VERSION),
				...u16(VERSION),
				...described,
				...u16(0),
				...u16(0),
				...u16(0),
				...u32(attributes),
				...u32(offset),
			]),
			name,
		],
	};
};

/**
 * A ZIP archive of `files`, stored, with an entry for each of `folders` that
 * no file is in, as the parts it is made of, in order: what a `Blob` is made
 * from without the whole archive ever being one buffer here (`save`). Pure:
 * the same files give the same bytes. Linear in the number of files and in
 * their size.
 *
 * The folders come first, as `apart` takes their names first. With none, the
 * archive is exactly what it was before folders could be given.
 *
 * Throws an `ArchiveLimitError`, which is a `RangeError`, rather than write an
 * archive a reader would misread: at the entry count and the total size where
 * the format's fields stop being numbers (`ZIP64_ENTRIES`), and past the
 * longest name a header can describe. All far beyond any folder of drawings, and a
 * wrong number in a header is a file that silently will not open.
 */
export const zipParts = (
	files: readonly ZipFile[],
	folders: readonly ZipFolder[] = []
): Bytes[] => {
	if (files.length >= ZIP64_ENTRIES) {
		throw new ArchiveLimitError('entries', 'Too many drawings for one archive');
	}
	const placed = apart(files, folders);
	if (placed.files.length + placed.folders.length >= ZIP64_ENTRIES) {
		throw new ArchiveLimitError('entries', 'Too many drawings for one archive');
	}

	const size = cell(0);
	const next = (file: ZipFile, attributes?: number): Entry => {
		const entry = entryFor(file, size.current, attributes);
		size.current += entry.size;
		return entry;
	};
	const entries = [
		...placed.folders.map((folder) =>
			next({ ...folder, path: `${folder.path}/`, content: '' }, DIRECTORY)
		),
		...placed.files.map((file) => next(file)),
	];
	const directory = concatBytes(entries.flatMap((entry) => entry.central));
	if (size.current + directory.length >= ZIP64_BYTES) {
		throw new ArchiveLimitError('bytes', 'Too much for one archive');
	}

	return [
		...entries.flatMap((entry) => entry.local),
		directory,
		Uint8Array.from([
			...u32(END_RECORD),
			...u16(0),
			...u16(0),
			...u16(entries.length),
			...u16(entries.length),
			...u32(directory.length),
			...u32(size.current),
			...u16(0),
		]),
	];
};

/** `zipParts`, as the one buffer they come to: for a reader, and for a test. */
export const zipOf = (files: readonly ZipFile[], folders: readonly ZipFolder[] = []): Bytes =>
	concatBytes(zipParts(files, folders));

/**
 * The drawings as the files a push would send — the row's SVG text, the same
 * bytes the sync store hands the engine — each at its own path. In path order,
 * then by id, so which of two drawings at one path is the numbered one does not
 * depend on how the caller came by them.
 */
export const filesOf = (drawings: readonly DrawingRecord[]): ZipFile[] =>
	[...drawings]
		.sort((a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id))
		.map((drawing) => ({
			path: drawing.path,
			content: drawing.text,
			modifiedAt: drawing.updatedAt,
		}));

/** How long the blob is kept for the browser to read, once the download is asked for. */
export const DOWNLOAD_GRACE_MS = 60_000;

const two = (value: number): string => String(value).padStart(2, '0');

const today = (): string => {
	const now = new Date();
	return `${String(now.getFullYear())}-${two(now.getMonth() + 1)}-${two(now.getDate())}`;
};

const save = (parts: readonly Bytes[], filename: string): void => {
	download(new Blob([...parts], { type: 'application/zip' }), filename, DOWNLOAD_GRACE_MS);
};

/** Everything one source holds that a push would put in its folder, as far as this device has it. */
export interface Library {
	drawings: DrawingRecord[];
	folders: ZipFolder[];
	/** The files beside the drawings whose bytes this device holds (skysa-notes #187), each at its own path. */
	files: ZipFile[];
	/**
	 * How many it does not: files the remote has that this device has never
	 * read, or holds an older version of. Not in the archive, and still in the
	 * source's storage, which is where the user is told to find them.
	 */
	missing: number;
}

const heldFiles = async (
	db: Pick<DrawDatabase, 'fileBytes'>,
	rows: readonly FileRecord[],
	at: number,
	accepts: (file: FileRecord, held: FileBytesRecord) => boolean = heldBytesAreCurrent
): Promise<{ files: ZipFile[]; missing: number }> => {
	const sorted = [...rows].sort(
		(a, b) => a.path.localeCompare(b.path) || a.id.localeCompare(b.id)
	);
	const held = await db.fileBytes.bulkGet(sorted.map(fileKey));
	const files = sorted.flatMap((file, index): ZipFile[] => {
		const bytes = held[index];
		return bytes !== undefined && accepts(file, bytes)
			? [{ path: file.path, content: new Uint8Array(bytes.bytes), modifiedAt: at }]
			: [];
	});
	return { files, missing: sorted.length - files.length };
};

const refuseOversize = (rows: readonly FileRecord[], held: ReadonlySet<string>): void => {
	const size = rows.reduce((total, file) => (held.has(file.id) ? total + file.size : total), 0);
	if (size >= ZIP64_BYTES) throw new ArchiveLimitError('bytes', 'Too much for one archive');
};

/**
 * Every live drawing, every folder and every file whose bytes are here, in one
 * source. One transaction, so they agree: a folder deleted between two reads
 * would otherwise leave its drawings in the archive, in a folder of their own
 * making.
 *
 * Not the tombstones: a deleted drawing is one a push would delete, and is not in
 * the folder the archive stands for.
 */
export const libraryOf = (db: DrawDatabase, connectionId: string): Promise<Library> =>
	db.transaction('r', [db.drawings, db.folders, db.files, db.fileBytes], async () => {
		const [drawings, folders, rows, held] = await Promise.all([
			rowsOf(db.drawings, connectionId).filter(isLive).toArray(),
			rowsOf(db.folders, connectionId).sortBy('path'),
			rowsOf(db.files, connectionId).toArray(),
			rowsOf(db.fileBytes, connectionId).primaryKeys(),
		]);
		refuseOversize(rows, new Set(held.map(([, id]) => id)));
		return {
			drawings,
			folders: folders.map((folder) => ({ path: folder.path, modifiedAt: folder.createdAt })),
			...(await heldFiles(db, rows, Date.now())),
		};
	});

/**
 * What a source never sent, as an archive's worth (docs/ARCHITECTURE.md §6):
 * the drawings the user was shown, the files not uploaded yet, and the files
 * those drawings link (`Unsynced.linked`) — each where this device holds its
 * bytes. One it does not is the remote's, or a copy to be made of
 * the remote's (`Unsynced.portable`), and is there still.
 *
 * A listed file goes in as whatever this device holds of it, stale or not.
 * Pending, its bytes are the only ones there are; bound, it is listed only
 * while the source is unchecked (`Unsynced.unverified`), and then the copy here
 * may be all that is left, which is the whole reason it was listed. A file
 * that is only linked is the remote's, and goes in only as the remote has it.
 */
export const unsentLibrary = (db: DrawDatabase, listed: Unsynced): Promise<Library> =>
	db.transaction('r', db.fileBytes, async () => {
		const unsent = new Set(listed.files.map((file) => file.id));
		return {
			drawings: listed.drawings,
			folders: [],
			...(await heldFiles(
				db,
				[
					...new Map(
						[...listed.files, ...listed.linked].map((file) => [file.id, file])
					).values(),
				],
				Date.now(),
				(file, held) => unsent.has(file.id) || heldBytesAreCurrent(file, held)
			)),
		};
	});

/**
 * Whether one source holds anything to download: a folder, a drawing that has
 * not been deleted, or a file whose bytes would go into the archive
 * (`heldFiles`). A file row alone is not enough: with no bytes here, the
 * download it offered would be an empty archive. It stops at the first drawing it
 * finds, since the panel asks it again every time a drawing is saved, and only
 * then looks at the files, whose bytes are read one at a time until one counts.
 */
export const holdsAnything = async (db: DrawDatabase, connectionId: string): Promise<boolean> =>
	(await rowsOf(db.folders, connectionId).count()) > 0 ||
	(await rowsOf(db.drawings, connectionId).filter(isLive).first()) !== undefined ||
	(await holdsFile(db, connectionId));

const holdsFile = (db: DrawDatabase, connectionId: string): Promise<boolean> =>
	db.transaction('r', db.files, db.fileBytes, async () => {
		const rows = new Map(
			(await rowsOf(db.files, connectionId).toArray()).map((file) => [file.id, file])
		);
		const held = await rowsOf(db.fileBytes, connectionId)
			.filter((bytes) => {
				const file = rows.get(bytes.id);
				return file !== undefined && heldBytesAreCurrent(file, bytes);
			})
			.first();
		return held !== undefined;
	});

/**
 * Save a library to the user's disk as one archive, empty folders and all.
 * The drawings first, so a file at a drawing's name — which the app never makes —
 * is the numbered one.
 */
export const downloadLibrary = (
	library: Library,
	filename = `${t('connection.download.fileName', { date: today() })}.zip`
): void => {
	save(zipParts([...filesOf(library.drawings), ...library.files], library.folders), filename);
};

/**
 * What a source never sent, to the user's disk (`unsentLibrary`): the disconnect
 * question's download, and a detached source's. `download` is the seam a test
 * replaces, as `downloadSource`'s is.
 */
export const downloadUnsent = async (
	db: DrawDatabase,
	listed: Unsynced,
	download: (library: Library) => void = downloadLibrary
): Promise<void> => {
	download(await unsentLibrary(db, listed));
};

/** Whether what a source never sent has anything an archive of it would hold. */
export const hasUnsentDownload = (listed: Unsynced): boolean =>
	listed.drawings.length > 0 || listed.portable.length > 0;

/**
 * One source, whole, to the user's disk (docs/ARCHITECTURE.md §7, "Getting a
 * library out").
 *
 * What the editors are holding is written first. The store alone would leave
 * out the stroke drawn a second ago, in the drawing the user most likely had in
 * mind when they asked.
 *
 * An editor can hold text the store would not take (a full disk, say), and
 * then the archive does not have it. It is made anyway — a download takes
 * nothing away, and what the store does have may be most of what matters,
 * at the moment storage is failing — and the answer says it is incomplete, so
 * the user is told rather than left to find out from the file. (A discard asks
 * the same question and refuses instead, because it would destroy what it had
 * not listed: `DetachedSource`.)
 *
 * `download` is the seam a test replaces, since jsdom cannot make a blob URL.
 */
export const downloadSource = async (
	db: DrawDatabase,
	connectionId: string,
	download: (library: Library) => void = downloadLibrary
): Promise<DownloadAnswer> => {
	const settled = await settleEditors();
	const library = await libraryOf(db, connectionId);
	download(library);
	return { incomplete: holdsTextFor(settled, connectionId), missing: library.missing };
};

/** What a download handed over without (`downloadSource`). */
export interface DownloadAnswer {
	/** An editor holds text the store would not take, and the archive lacks it. */
	incomplete: boolean;
	/** Files the source has that this device holds no current bytes of (`Library.missing`). */
	missing: number;
}

/** Said once an incomplete archive has been handed over (`downloadSource`). */
export const INCOMPLETE_DOWNLOAD = t('connection.download.incomplete');

/**
 * What to tell the user once an archive has been handed over, if anything:
 * the text that is missing from it first, since only the user can save that,
 * and otherwise the files this device has no current copy of — never read
 * here, or read before the remote changed them — which the source's storage
 * still has.
 */
export const downloadNotice = ({ incomplete, missing }: DownloadAnswer): string | null => {
	if (incomplete) return INCOMPLETE_DOWNLOAD;
	if (missing === 0) return null;
	return t('connection.download.missing', { count: missing });
};

/**
 * What to tell the user when a download did not happen, in their words rather
 * than the format's. Every one of these was thrown before the browser was
 * handed anything, so each can say that nothing was downloaded.
 */
export const downloadProblem = (error: unknown): string => {
	if (!(error instanceof ArchiveLimitError)) {
		return t('connection.download.failed');
	}
	switch (error.limit) {
		case 'entries':
			return t('connection.download.tooMany', { most: ZIP64_ENTRIES - 1 });
		case 'bytes':
			return t('connection.download.tooLarge');
		case 'name':
			return t('connection.download.tooLong');
	}
};
