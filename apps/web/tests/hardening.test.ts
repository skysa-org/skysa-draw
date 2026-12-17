import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

import { switchedOff } from '@skysa/eslint-config';
import { describe, expect, it } from 'vitest';

const CEILING: Readonly<Record<string, number>> = {
	'skysa/no-effects': 31,
	'skysa/no-timers': 0,
	'skysa/no-comments': 16967,
};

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

const switches = (): string[] => {
	const files = filesUnder(repo);
	expect(files).toContain(here);
	return files.flatMap((path) =>
		switchedOff(readFileSync(path, 'utf8'), path).map(
			(found) => `${relative(repo, path)}:${found}`
		)
	);
};

type Suppressions = Record<string, Record<string, { count: number }>>;

describe('the lint baseline', () => {
	it('suppresses only the allowed rules, each exactly its ceiling, in files that exist', () => {
		expect(existsSync(suppressions)).toBe(true);
		const baseline = JSON.parse(readFileSync(suppressions, 'utf8')) as Suppressions;
		const entries = Object.entries(baseline);
		const counts = entries.flatMap(([, byRule]) => Object.entries(byRule));
		const totals = Object.fromEntries(
			Object.keys(CEILING).map((rule) => [
				rule,
				counts
					.filter(([name]) => name === rule)
					.reduce((sum, [, { count }]) => sum + count, 0),
			])
		);

		expect(counts.map(([rule]) => rule).filter((rule) => !(rule in CEILING))).toEqual([]);
		expect(totals).toEqual(CEILING);
		expect(
			entries.map(([file]) => file).filter((file) => !existsSync(join(repo, file)))
		).toEqual([]);
	});
});

describe('every source file', () => {
	it('is read by a guard that sees a rule switched off', () => {
		expect(
			switchedOff(
				'// eslint-disable-next-line skysa/no-timers -- probe\n',
				join(repo, 'probe.ts')
			)
		).toHaveLength(1);
		expect(switchedOff('/* eslint-disable */\n', join(repo, 'probe.ts'))).toHaveLength(1);
	});

	it('switches off no skysa/ rule, and no rule without naming it', () => {
		expect(switches()).toEqual([]);
	}, 60_000);
});
