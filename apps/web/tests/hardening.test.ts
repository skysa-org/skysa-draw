import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const ALLOWED = ['skysa/no-effects', 'skysa/no-timers', 'skysa/no-comments'];
const CEILING = 0;

const here = fileURLToPath(import.meta.url);
const repo = join(dirname(here), '..', '..', '..');
const suppressions = join(repo, 'eslint-suppressions.json');

const SKIP = new Set([
	'node_modules',
	'dist',
	'dev-dist',
	'coverage',
	'.wrangler',
	'.git',
	'.claude',
]);
const GENERATED = new Set(['routeTree.gen.ts', 'worker-configuration.d.ts']);
const SOURCE = /\.(?:ts|tsx|js|mjs|cjs)$/;

const filesUnder = (dir: string): string[] =>
	readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		if (entry.isSymbolicLink()) return [];
		const path = join(dir, entry.name);
		if (entry.isDirectory()) return SKIP.has(entry.name) ? [] : filesUnder(path);
		return entry.isFile() && SOURCE.test(entry.name) && !GENERATED.has(entry.name)
			? [path]
			: [];
	});

const DIRECTIVE = new RegExp(
	String.raw`(?:\/\/|\/\*)\s*` +
		['eslint', 'disable'].join('-') +
		String.raw`(?:-line|-next-line)?\b([^\n]*)`,
	'g'
);

const rulesOf = (rest: string): string[] =>
	(rest.split('*/')[0] ?? '')
		.split(/\s--\s/)[0]
		?.split(',')
		.map((rule) => rule.trim())
		.filter((rule) => rule !== '') ?? [];

const directives = (): { file: string; rules: string[] }[] => {
	const files = filesUnder(repo);
	expect(files).toContain(here);
	return files.flatMap((path) =>
		[...readFileSync(path, 'utf8').matchAll(DIRECTIVE)].map((match) => ({
			file: relative(repo, path),
			rules: rulesOf(match[1] ?? ''),
		}))
	);
};

type Suppressions = Record<string, Record<string, { count: number }>>;

describe('the lint baseline', () => {
	it('suppresses only the allowed rules, no more than the ceiling, in files that exist', () => {
		if (!existsSync(suppressions)) {
			expect(existsSync(suppressions)).toBe(false);
			return;
		}
		const baseline = JSON.parse(readFileSync(suppressions, 'utf8')) as Suppressions;
		const entries = Object.entries(baseline);
		const rules = entries.flatMap(([, byRule]) => Object.keys(byRule));
		const total = entries
			.flatMap(([, byRule]) => Object.values(byRule))
			.reduce((sum, { count }) => sum + count, 0);

		expect(rules.filter((rule) => !ALLOWED.includes(rule))).toEqual([]);
		expect(total).toBeLessThanOrEqual(CEILING);
		expect(
			entries.map(([file]) => file).filter((file) => !existsSync(join(repo, file)))
		).toEqual([]);
	});
});

describe('every source file', () => {
	it('disables no skysa/ rule inline', () => {
		expect(
			directives().filter(({ rules }) => rules.some((rule) => rule.startsWith('skysa/')))
		).toEqual([]);
	});

	it('disables no rule without naming it', () => {
		expect(directives().filter(({ rules }) => rules.length === 0)).toEqual([]);
	});
});
