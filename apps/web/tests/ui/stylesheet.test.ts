import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

const here = dirname(fileURLToPath(import.meta.url));

const css = readFileSync(join(here, '../../src/styles/ui.css'), 'utf8').replace(
	/\/\*[\s\S]*?\*\//g,
	''
);

const declarationsOf = (selector: string): string => {
	const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
	return rules
		.filter(([, selectors]) =>
			(selectors ?? '')
				.split(',')
				.map((each) => each.trim())
				.includes(selector)
		)
		.map(([, , body]) => body)
		.join('\n');
};

describe('ui.css', () => {
	it('sets the shared sizes on :root', () => {
		const root = declarationsOf(':root');
		expect(root).toContain('--target: 2.75rem;');
		expect(root).toContain('--rail: 3.25rem;');
		expect(root).toContain('--dock: 17.5rem;');
		expect(root).toContain('--sheet-max: 70dvh;');
	});

	it.each([
		'.icon-button',
		'.toggle',
		'.color-none',
		'.color-recent-swatch',
		'.menu-item',
		'.select-button',
		'.color-hex',
	])('keeps %s at least a target in either direction', (selector) => {
		const rule = declarationsOf(selector);
		expect(rule).toMatch(/min-height: var\(--target\)/);
		expect(rule).toMatch(/min-width: var\(--target\)/);
	});

	it.each(['.color-swatch', '.sheet-handle', '.slider input'])(
		'makes %s a target tall',
		(selector) => {
			expect(declarationsOf(selector)).toMatch(/(^|[^-])height: var\(--target\)/m);
		}
	);

	it('puts a sheet and a drawer over the canvas, at --z-sheet, on a backdrop', () => {
		expect(declarationsOf('.panel-host')).toContain('position: fixed;');
		expect(declarationsOf('.panel-host')).toContain('z-index: var(--z-sheet);');
		expect(declarationsOf('.panel-backdrop')).toContain('z-index: var(--z-sheet);');
		expect(declarationsOf('.panel-sheet')).toContain(
			'max-height: min(var(--sheet-max), var(--viewport-height, 100dvh));'
		);
	});

	it('lifts a sheet above the on-screen keyboard by the visual viewport', () => {
		expect(declarationsOf('.panel-sheet')).toContain(
			'inset: auto 0 var(--viewport-bottom, 0px);'
		);
	});

	it('keeps a sheet and a drawer clear of the safe areas', () => {
		const sheet = declarationsOf('.panel-sheet');
		['bottom', 'left', 'right'].forEach((side) => {
			expect(sheet).toContain(`env(safe-area-inset-${side})`);
		});
		expect(declarationsOf('.panel-drawer')).toContain('env(safe-area-inset-top)');
		expect(declarationsOf('.panel-drawer')).toContain('env(safe-area-inset-bottom)');
		expect(declarationsOf('.panel-drawer-end')).toContain('env(safe-area-inset-right)');
		expect(declarationsOf('.panel-drawer-start')).toContain('env(safe-area-inset-left)');
	});

	it('keeps a group of choices whole along a bar, whose buttons are each a target', () => {
		expect(declarationsOf('.choice-buttons')).toContain('flex: none;');
		expect(declarationsOf('.icon-button')).toMatch(/min-width: var\(--target\)/);
	});

	it('lets a panel’s title take the header’s room, so its close control sits at the end', () => {
		const title = declarationsOf('.panel-title');
		expect(title).toContain('flex: 1;');
		expect(title).toContain('text-overflow: ellipsis;');
		expect(title).not.toMatch(/flex: none/);
	});

	it('parts a bar’s groups with one hairline rule, across the bar either way', () => {
		expect(declarationsOf('.toolbar-rule')).toContain('background: var(--border);');
		expect(declarationsOf('.toolbar-horizontal .toolbar-rule')).toContain('width: 1px;');
		expect(declarationsOf('.toolbar-vertical .toolbar-rule')).toContain('height: 1px;');
	});

	it('marks a tool with a menu in its corner, and draws a menu’s chosen item as a pressed tool', () => {
		expect(declarationsOf(".tool-button[aria-haspopup='menu']::after")).toContain(
			'position: absolute;'
		);
		expect(declarationsOf(".menu-item[aria-checked='true']")).toContain(
			'background: var(--on-bg);'
		);
	});

	it('docks a column the width of --dock', () => {
		expect(declarationsOf('.panel-dock')).toContain('width: var(--dock);');
	});

	it('sits the colors’ button in the bar as any tool’s, the mark its face, with the edge its squares are drawn in', () => {
		expect(declarationsOf('.color-pair')).toContain('display: contents;');
		expect(declarationsOf('.tool-button-icon > .color-pair-mark')).toMatch(
			/height: [\d.]+rem;/
		);
		expect(declarationsOf('.color-pair-mark')).toMatch(/--pair-edge: /);
		expect(css).not.toMatch(/\.color-pair-(slot|fill|stroke|swap|both)\b/);
	});

	it('keeps a color’s row of swatch, hex and None whole, and stacks the name over it in a panel or a dialog', () => {
		expect(declarationsOf('.color-field-row')).toContain('flex: none;');
		expect(declarationsOf('.color-field-row')).not.toContain('flex-wrap: wrap;');
		expect(declarationsOf('.color-none')).toContain('white-space: nowrap;');
		expect(declarationsOf('.color-field-inline')).toContain('flex: none;');
		expect(declarationsOf('.color-field-stacked')).toContain('flex-direction: column;');
		expect(declarationsOf('.color-field-stacked .color-hex')).toContain('flex: 1 1 0;');
	});

	it('gives a stacked color and Fill…’s groups the one look: a step apart, a hair within, a quiet name over each', () => {
		expect(declarationsOf('.field-groups')).toContain('gap: var(--space-m);');
		const group = declarationsOf('.field-group');
		expect(group).toBe(declarationsOf('.color-field-stacked'));
		expect(group).toContain('gap: var(--space-2xs);');
		expect(declarationsOf('.field-legend')).toContain('color: var(--muted);');
		expect(declarationsOf('.field-legend')).toContain('font-size: var(--text-s);');
		expect(declarationsOf('legend.field-legend')).toContain(
			'margin-block-end: var(--space-2xs);'
		);
	});

	it('covers the whole window while work is under way, over every sheet, clear of the safe areas', () => {
		const cover = declarationsOf('.applying');
		expect(cover).toContain('position: fixed;');
		expect(cover).toContain('inset: 0;');
		expect(cover).toContain('z-index: var(--z-dialog-menu);');
		expect(cover).toContain('touch-action: none;');
		['top', 'right', 'bottom', 'left'].forEach((side) => {
			expect(cover).toContain(`env(safe-area-inset-${side})`);
		});
		expect(cover).toContain('background: rgb(0 0 0 / 0.25);');
		expect(declarationsOf('.panel-backdrop')).toContain('background: rgb(0 0 0 / 0.25);');
		['border: 1px solid var(--border);', 'border-radius: var(--radius-m);'].forEach((edge) => {
			expect(declarationsOf('.applying-card')).toContain(edge);
			expect(declarationsOf('.notice-card')).toContain(edge);
		});
	});

	it('fades the cover in and moves its bar by what the compositor runs: opacity and transform', () => {
		expect(declarationsOf('.applying')).toMatch(/animation: fade-in var\(--duration-l\)/);
		expect(declarationsOf('.applying-bar::before')).toMatch(
			/animation: applying-bar calc\(var\(--duration-xl\) \* 4\) linear infinite;/
		);
		const bar = /@keyframes applying-bar \{([\s\S]*?)\n\}/.exec(css)?.[1] ?? '';
		expect(bar).toContain('transform: translateX(-100%);');
		expect(bar).not.toMatch(/(^|[^-])(left|width|margin|inset)[^-]*:/m);
	});
});

describe('base.css and tokens.css', () => {
	const baseCss = readFileSync(join(here, '../../src/styles/base.css'), 'utf8').replace(
		/\/\*[\s\S]*?\*\//g,
		''
	);
	const tokensCss = readFileSync(join(here, '../../src/styles/tokens.css'), 'utf8');

	const baseDeclarationsOf = (selector: string): string => {
		const rules = [...baseCss.matchAll(/([^{}]+)\{([^{}]*)\}/g)];
		return rules
			.filter(([, selectors]) =>
				(selectors ?? '')
					.split(/,(?![^(]*\))/)
					.map((each) => each.trim())
					.includes(selector)
			)
			.map(([, , body]) => body)
			.join('\n');
	};

	const FIELD_RING =
		':where(\n\tinput:not(:is(.radio-row, .check-row, .color-swatch) input),\n\ttextarea,\n\tselect,\n\tsummary\n):focus-visible';

	it('keeps the fields’ shared ring below their own rings in specificity', () => {
		expect(baseCss).not.toMatch(/(^|[\s,])(textarea|select|summary):focus-visible/);
		expect(baseDeclarationsOf(FIELD_RING)).toContain('outline: 2px solid var(--ring);');
	});

	it('gives form controls and list rows unified focus-visible rings', () => {
		[
			'button:focus-visible',
			'a:focus-visible',
			FIELD_RING,
			"[role='button']:focus-visible",
		].forEach((selector) => {
			expect(baseDeclarationsOf(selector)).toContain('outline: 2px solid var(--ring);');
		});

		[
			'.drawing-row:focus-visible',
			'.folder-row:focus-visible',
			'.source-tab:focus-visible',
		].forEach((selector) => {
			expect(baseDeclarationsOf(selector)).toContain('outline-offset: -2px;');
		});
	});

	it('leaves an input in a row or swatch that rings itself to that ring alone', () => {
		const dialogsCss = readFileSync(join(here, '../../src/styles/dialogs.css'), 'utf8');
		expect(dialogsCss).toMatch(
			/\.radio-row:has\(:focus-visible\),\s*\.check-row:has\(:focus-visible\)/
		);
		expect(baseCss).not.toMatch(/(^|[\s,])input:focus-visible/);
		const ringed = baseDeclarationsOf(FIELD_RING);
		expect(ringed).toContain('outline: 2px solid var(--ring);');
	});

	it('contains no dead skysa-notes selectors or tokens', () => {
		expect(baseCss).not.toMatch(
			/\.app-frame\.compact|@container note|\.note-view|\.slash-item|\.toolbar-panel|\.slash-menu|\.inline-toolbar|\.source-search|\.format-toolbar-bottom|\.options-menu-rises|\.tok-|button\.row|\.toolbar-item/
		);
		expect(tokensCss).not.toMatch(
			/--find-match|--find-current|--tok-|cardMotion\.ts|ProseMirror/
		);
	});
});
