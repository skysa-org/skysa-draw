import { type AreaMode, TOOL_IDS, type ToolId } from './tools/types.js';

/** The letter that picks each tool, as Figma, Illustrator, Photoshop and Krita agree on it. */
export const TOOL_KEYS: Readonly<Record<ToolId, string>> = {
	select: 'V',
	node: 'A',
	hand: 'H',
	zoom: 'Z',
	pencil: 'N',
	brush: 'B',
	eraser: 'E',
	smudge: 'S',
	remove: 'J',
	redEye: 'J',
	fill: 'G',
	eyedropper: 'I',
	rectangle: 'R',
	ellipse: 'O',
	line: 'L',
	pen: 'P',
	text: 'T',
	marquee: 'M',
	lasso: 'Q',
	wand: 'W',
	crop: 'C',
};

export const EDIT_ACTIONS = [
	'undo',
	'redo',
	'fit',
	'actualSize',
	'zoomIn',
	'zoomOut',
	'delete',
	'escape',
	'sizeUp',
	'sizeDown',
	'swapColors',
	'resetColors',
	'newLayer',
	'duplicate',
	'selectAll',
	'deselect',
	'selectInverse',
	'feather',
	'layerViaCut',
	'fillArea',
	'fillAreaStroke',
	'fillDialog',
	'commit',
	'toggleSnap',
] as const;

export type EditAction = (typeof EDIT_ACTIONS)[number];

/** What is read of a keyboard event: the key and its modifiers, and where it was aimed. */
export type KeyLike = Readonly<{
	key: string;
	ctrlKey: boolean;
	metaKey: boolean;
	shiftKey: boolean;
	altKey: boolean;
	target?: EventTarget | null;
}>;

const TYPING =
	'input, textarea, select, [role="combobox"], [contenteditable]:not([contenteditable="false"])';

/** Whether the keys are going into a field, where a letter is a letter and not a tool. */
export const isTyping = (target: EventTarget | null | undefined): boolean =>
	target instanceof Element && target.closest(TYPING) !== null;

const PRESSED_BY_SPACE =
	'button, summary, [role="button"], [role="checkbox"], [role="switch"], [role="radio"], [role="tab"], [role="option"], [role="menuitem"], [role="menuitemcheckbox"], [role="menuitemradio"]';

const PRESSED_BY_ENTER = `${PRESSED_BY_SPACE}, a[href], [role="link"]`;

const pressesControl = (
	target: EventTarget | null | undefined,
	pressed: Node | null | undefined,
	controls = PRESSED_BY_SPACE
): boolean =>
	target instanceof Element &&
	target.matches(controls) &&
	!(pressed instanceof Node && target.contains(pressed));

/**
 * Whether the key is the one held for the hand, whatever the tool: Space, as
 * in every editor, bare and outside a field, and not on a control the
 * keyboard is on, which Space presses. `pressed` is what the last pointer
 * press landed on. The viewport pans while it is down; its keyup is read as
 * any Space, so a modifier pressed meanwhile does not leave the hand held.
 */
export const isHandKey = (event: KeyLike, pressed?: Node | null): boolean =>
	event.key === ' ' &&
	!event.ctrlKey &&
	!event.metaKey &&
	!event.altKey &&
	!isTyping(event.target) &&
	!pressesControl(event.target, pressed);

/**
 * Whether Enter is the canvas's, to finish what is under way (`commit`):
 * Transform selection's Apply. Bare, outside a field, and not on a control
 * the keyboard is on, whose own Enter it is, as Space's is (`isHandKey`); a
 * control the last pointer press was in keeps the focus in Chrome, but the
 * key is not aimed at it, and is the canvas's.
 */
export const isCommitKey = (event: KeyLike, pressed?: Node | null): boolean =>
	event.key === 'Enter' &&
	!event.ctrlKey &&
	!event.metaKey &&
	!event.altKey &&
	!event.shiftKey &&
	!isTyping(event.target) &&
	!pressesControl(event.target, pressed, PRESSED_BY_ENTER);

const NUDGES: Readonly<Record<string, readonly [number, number]>> = {
	ArrowLeft: [-1, 0],
	ArrowRight: [1, 0],
	ArrowUp: [0, -1],
	ArrowDown: [0, 1],
};

/** How far an arrow nudges what is selected; none with another modifier, or in a field. */
export const nudgeFor = (event: KeyLike): readonly [number, number] | undefined => {
	const step = NUDGES[event.key];
	if (step === undefined || event.ctrlKey || event.metaKey || event.altKey) return undefined;
	if (isTyping(event.target)) return undefined;
	const by = event.shiftKey ? 10 : 1;
	return [step[0] * by, step[1] * by];
};

/** Which of the two keys were held as a drag or a click began. */
export type Held = Readonly<{ shiftKey: boolean; altKey: boolean }>;

const MODE_KEYS: readonly (readonly [AreaMode, Held])[] = [
	['add', { shiftKey: true, altKey: false }],
	['subtract', { shiftKey: false, altKey: true }],
	['intersect', { shiftKey: true, altKey: true }],
];

/** The keys that make a drag or a click in `mode`; none for a new selection. */
export const areaModeKeys = (mode: AreaMode): Held | undefined =>
	MODE_KEYS.find(([each]) => each === mode)?.[1];

/**
 * The mode a drag or a click is made in: the one its keys make, else the
 * option's (`ToolOptions.areaMode`).
 */
export const areaModeOf = (held: Held, option: AreaMode): AreaMode =>
	MODE_KEYS.find(
		([, keys]) => keys.shiftKey === held.shiftKey && keys.altKey === held.altKey
	)?.[0] ?? option;

const toolsOfKey = (letter: string): readonly ToolId[] =>
	TOOL_IDS.filter((id) => TOOL_KEYS[id] === letter);

/**
 * The tool a letter picks, in either case, so Caps Lock changes nothing.
 * A letter shared by a group, as Photoshop's J is its healing tools', picks
 * the first of them, or keeps the one in hand where that is of the group;
 * Shift with it goes to the group's next, as Photoshop's Shift J does, and
 * with a letter of one tool Shift picks nothing. No other modifier picks a
 * tool, so the platform does not matter here; the parameter is taken so
 * the frame calls this and `editActionFor` alike.
 */
export const toolFor = (event: KeyLike, _isMac: boolean, current?: ToolId): ToolId | undefined => {
	if (event.ctrlKey || event.metaKey || event.altKey) return undefined;
	if (event.key.length !== 1 || isTyping(event.target)) return undefined;
	const group = toolsOfKey(event.key.toUpperCase());
	const at = current === undefined ? -1 : group.indexOf(current);
	if (!event.shiftKey) return at === -1 ? group[0] : current;
	return group.length > 1 ? group[(at + 1) % group.length] : undefined;
};

const keyOf = (event: KeyLike): string =>
	event.key.length === 1 ? event.key.toLowerCase() : event.key;

const PRIMARY_ACTIONS: Readonly<Record<string, EditAction>> = {
	z: 'undo',
	y: 'redo',
	'0': 'fit',
	'1': 'actualSize',
	'=': 'zoomIn',
	'+': 'zoomIn',
	'-': 'zoomOut',
	j: 'duplicate',
	a: 'selectAll',
	d: 'deselect',
	Backspace: 'fillAreaStroke',
};

// https://support.google.com/chrome/answer/157179
const PRIMARY_SHIFT_ACTIONS: Readonly<Record<string, EditAction>> = {
	z: 'redo',
	n: 'newLayer',
	'=': 'zoomIn',
	'+': 'zoomIn',
	i: 'selectInverse',
	j: 'layerViaCut',
	';': 'toggleSnap',
	':': 'toggleSnap',
};

const BARE_ACTIONS: Readonly<Record<string, EditAction>> = {
	Insert: 'newLayer',
	Enter: 'commit',
};

const SHIFT_ACTIONS: Readonly<Record<string, EditAction>> = {
	F5: 'fillDialog',
	F6: 'feather',
	Backspace: 'fillDialog',
};

const ALT_ACTIONS: Readonly<Record<string, EditAction>> = {
	Backspace: 'fillArea',
};

const PLAIN_ACTIONS: Readonly<Record<string, EditAction>> = {
	Delete: 'delete',
	Backspace: 'delete',
	']': 'sizeUp',
	'[': 'sizeDown',
	x: 'swapColors',
	d: 'resetColors',
};

const altActionFor = (event: KeyLike): EditAction | undefined =>
	event.ctrlKey || event.metaKey || event.shiftKey ? undefined : ALT_ACTIONS[event.key];

/**
 * The editing action a key asks for: with the primary key, ⌘ on a Mac and
 * Ctrl elsewhere, the ones users know from every editor; without one, the
 * bare keys, and Alt with Backspace. None while typing in a field, where
 * Backspace deletes a letter and Alt with it a word, except Escape, which
 * always means stop.
 */
export const editActionFor = (event: KeyLike, isMac: boolean): EditAction | undefined => {
	if (event.key === 'Escape') return 'escape';
	if (isTyping(event.target)) return undefined;
	if (event.altKey) return altActionFor(event);
	const primary = isMac ? event.metaKey : event.ctrlKey;
	if (primary) return (event.shiftKey ? PRIMARY_SHIFT_ACTIONS : PRIMARY_ACTIONS)[keyOf(event)];
	if (event.ctrlKey || event.metaKey) return undefined;
	const modified = event.shiftKey ? SHIFT_ACTIONS[event.key] : BARE_ACTIONS[event.key];
	return modified ?? PLAIN_ACTIONS[keyOf(event)];
};

/** The letter shown beside a tool's name. */
export const shortcutLabel = (id: ToolId): string => TOOL_KEYS[id];

/** The primary key's name beside an editing action: the glyph on a Mac's keyboard, the word on others'. */
export const primaryKeyLabel = (isMac: boolean): string => (isMac ? '⌘' : 'Ctrl');

type Chord = Readonly<{ key: string; primary?: boolean; shift?: boolean; alt?: boolean }>;

const SHORTCUTS: Readonly<Record<EditAction, Chord>> = {
	undo: { key: 'Z', primary: true },
	redo: { key: 'Z', primary: true, shift: true },
	fit: { key: '0', primary: true },
	actualSize: { key: '1', primary: true },
	zoomIn: { key: '+', primary: true },
	zoomOut: { key: '-', primary: true },
	delete: { key: 'Delete' },
	newLayer: { key: 'Insert' },
	duplicate: { key: 'J', primary: true },
	selectAll: { key: 'A', primary: true },
	deselect: { key: 'D', primary: true },
	selectInverse: { key: 'I', primary: true, shift: true },
	feather: { key: 'F6', shift: true },
	layerViaCut: { key: 'J', primary: true, shift: true },
	fillArea: { key: 'Backspace', alt: true },
	fillAreaStroke: { key: 'Backspace', primary: true },
	fillDialog: { key: 'F5', shift: true },
	sizeDown: { key: '[' },
	sizeUp: { key: ']' },
	swapColors: { key: 'X' },
	resetColors: { key: 'D' },
	commit: { key: 'Enter' },
	escape: { key: 'Escape' },
	toggleSnap: { key: ';', primary: true, shift: true },
};

export const SHORTCUTS_KEY = '?';

const MAC_GLYPHS: Readonly<Record<string, string>> = {
	Backspace: '⌫',
	Delete: '⌫',
	Enter: '↩',
	Escape: '⎋',
	' ': 'Space',
};

const KEY_NAMES: Readonly<Record<string, string>> = { Escape: 'Esc', ' ': 'Space' };

const chordLabel = (chord: Chord, isMac: boolean): string => {
	if (isMac) {
		const held = [
			chord.alt === true && '⌥',
			chord.shift === true && '⇧',
			chord.primary === true && '⌘',
		];
		return `${held.filter((glyph) => glyph !== false).join('')}${MAC_GLYPHS[chord.key] ?? chord.key}`;
	}
	const held = [
		chord.primary === true && 'Ctrl',
		chord.shift === true && 'Shift',
		chord.alt === true && 'Alt',
	];
	return [...held.filter((name) => name !== false), KEY_NAMES[chord.key] ?? chord.key].join('+');
};

/** The key shown beside an action in a menu or a tooltip; none for New layer on a Mac, whose Insert a tab cannot have. */
export const shortcutFor = (action: EditAction | undefined, isMac: boolean): string | undefined => {
	if (action === undefined || (isMac && action === 'newLayer')) return undefined;
	return chordLabel(SHORTCUTS[action], isMac);
};

/**
 * The app's own keys, which are not the editor's: heard wherever the focus
 * is, the canvas, the library or a field, since what they do is not about
 * what is under them. `search` puts the cursor in the search field
 * (docs/decisions/0008-search.md).
 */
export const HELD_ACTIONS = ['pan', 'nudge', 'nudgeFar'] as const;

export type HeldAction = (typeof HELD_ACTIONS)[number];

const ARROWS = '←↑→↓';

const HELD_SHORTCUTS: Readonly<Record<HeldAction, Chord>> = {
	pan: { key: ' ' },
	nudge: { key: ARROWS },
	nudgeFar: { key: ARROWS, shift: true },
};

/** The keys for what `isHandKey` and `nudgeFor` read: Space held to pan, and the arrows, alone or with Shift. */
export const heldShortcutFor = (action: HeldAction, isMac: boolean): string =>
	chordLabel(HELD_SHORTCUTS[action], isMac);

export const APP_ACTIONS = ['search'] as const;

export type AppAction = (typeof APP_ACTIONS)[number];

// https://support.google.com/chrome/answer/157179
const APP_SHORTCUTS: Readonly<Record<AppAction, Chord>> = {
	search: { key: 'F', primary: true, shift: true },
};

/**
 * The app's action a key asks for: the platform's primary key, ⌘ on a Mac
 * and Ctrl elsewhere, with exactly the modifiers its chord has, in either
 * case, in a field too.
 */
export const appActionFor = (event: KeyLike, isMac: boolean): AppAction | undefined => {
	const primary = isMac ? event.metaKey : event.ctrlKey;
	const other = isMac ? event.ctrlKey : event.metaKey;
	if (other || event.altKey) return undefined;
	return APP_ACTIONS.find((action) => {
		const chord = APP_SHORTCUTS[action];
		return (
			(chord.primary === true) === primary &&
			(chord.shift === true) === event.shiftKey &&
			keyOf(event) === chord.key.toLowerCase()
		);
	});
};

/** The key shown beside one of the app's actions, as `shortcutFor` shows an editing action's. */
export const appShortcutFor = (action: AppAction, isMac: boolean): string =>
	chordLabel(APP_SHORTCUTS[action], isMac);
