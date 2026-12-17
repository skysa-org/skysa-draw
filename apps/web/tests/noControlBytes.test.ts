import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = fileURLToPath(import.meta.url);
const repo = join(dirname(here), '..', '..', '..');

const TAB_LF_CR = new Set([0x09, 0x0a, 0x0d]);

const SKIP = new Set([
	'node_modules',
	'.git',
	'dist',
	'build',
	'coverage',
	'.wrangler',
	'.turbo',
	'.vite',
]);

const SKIP_FILES = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

const BINARY =
	/\.(?:png|jpg|jpeg|gif|webp|avif|ico|svgz|woff2?|ttf|otf|eot|pdf|zip|gz|br|zst|tar|7z|mp3|mp4|m4a|mov|webm|wasm|node|docx|xlsx|pptx)$/i;

const isBinary = (path: string): boolean => BINARY.test(path) && !path.endsWith('.md');

const filesUnder = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.isSymbolicLink()) return [];
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : filesUnder(path);
		return entry.isFile() && !SKIP_FILES.has(entry.name) ? [path] : [];
	});

const trackedOrNothing = (): ReadonlySet<string> => {
	try {
		const paths = execFileSync('git', ['ls-files', '-z'], {
			cwd: repo,
			encoding: 'utf8',
			maxBuffer: 32 << 20,
			stdio: ['ignore', 'pipe', 'ignore'],
		})
			.split('\0')
			.filter((path) => path !== '')
			.map((path) => join(repo, path));
		return new Set(paths.includes(here) ? paths : []);
	} catch {
		return new Set();
	}
};

const sources = (): string[] => [
	...readdirSync(repo, { withFileTypes: true })
		.filter((entry) => entry.isFile() && !SKIP_FILES.has(entry.name))
		.map((entry) => join(repo, entry.name)),
	...['apps', 'packages', 'docs', '.github', '.changeset'].flatMap((dir) =>
		filesUnder(join(repo, dir))
	),
];

describe('every source file', () => {
	it('is free of control bytes that would make git call it binary', () => {
		const walked = sources();
		const tracked = trackedOrNothing();
		const files = tracked.size === 0 ? walked : walked.filter((path) => tracked.has(path));

		expect(files, 'the walk finds this very file, so it is looking at something').toContain(
			here
		);

		const offenders = files
			.filter((path) => !isBinary(path))
			.flatMap((path) => {
				const bytes = readFileSync(path);
				const offender = bytes.find((byte) => byte < 0x20 && !TAB_LF_CR.has(byte));
				return offender === undefined
					? []
					: [
							`${relative(repo, path)}: 0x${offender
								.toString(16)
								.padStart(2, '0')} at byte ${String(bytes.indexOf(offender))} — ` +
								'escape it (\\u0000 and friends); or, if this file is not text, ' +
								'add its extension to BINARY, or its name to SKIP_FILES when it ' +
								'is a local file nobody commits',
						];
			});

		expect(offenders).toEqual([]);
	});
});
