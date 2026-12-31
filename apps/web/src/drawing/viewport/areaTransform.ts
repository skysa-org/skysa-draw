import { cell } from '@skysa/storage';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

import { covered } from '../../components/ui/Cover.js';
import { areShortcutsSuspended } from '../../components/ui/modalState.js';
import {
	type Box,
	IDENTITY,
	type Mat,
	multiply,
	type Point,
	sameMatrix,
	translate,
} from '../geometry.js';
import { editActionFor, isCommitKey, isTyping, nudgeFor } from '../keys.js';
import type { SelectionActionId } from '../selectionActions.js';
import { areaPolygons } from '../tools/raster/area.js';
import {
	type Grip,
	GRIP_CURSORS,
	gripAt,
	gripMatrix,
	type Outline,
	placeOutline,
} from '../tools/raster/areaTransform.js';
import type { PointerSample, Region, ToolBehavior, ToolId } from '../tools/types.js';
import { drawSelectionBox } from '../tools/vector/selection.js';
import { type Observable, observable } from './observable.js';
import { IS_MAC, pointOf } from './pointer.js';
import type { ViewportSelection } from './selectionState.js';
import type { View } from './transform.js';

const OWN_ACTIONS: ReadonlySet<SelectionActionId> = new Set([
	'transformSelection',
	'applyTransform',
	'cancelTransform',
]);

type Deps = Readonly<{
	region: Observable<Region | undefined>;
	transforming: Observable<boolean>;
	view: Observable<View>;
	layer: () => SVGSVGElement | null;
	abandon: () => void;
}>;

type Drag = Readonly<{ grip: Grip; from: Point; box: Box; start: Mat }>;

type Session = Readonly<{
	original: Region;
	outline: Outline;
	home: Box;
	matrix: Mat;
	box: Box;
	shown: Region;
	back: readonly Mat[];
	forward: readonly Mat[];
	drag: Drag | undefined;
}>;

export type AreaTransform = Readonly<{
	/** The box put on the area's outline; whether there was an outline to put it on. */
	start: () => boolean;
	/** The outline kept as it is now; whether a transform was on. */
	apply: () => boolean;
	/** The outline put back as it was; whether a transform was on. */
	cancel: () => boolean;
	active: () => boolean;
	/** What takes the canvas's presses and hover while the transform is on. */
	behavior: ToolBehavior;
	/**
	 * Enter, Escape and the arrows while the transform is on, `pressed` being
	 * what the last pointer press was in: whether the key was the transform's.
	 */
	key: (event: KeyboardEvent, pressed: Node | null) => boolean;
	/** A step back, or forward: whether the transform took it, which it does whenever it is on. */
	undo: () => boolean;
	redo: () => boolean;
	/** The selection's actions as `run` does them, each applying the transform first unless it is its own. */
	applyingFirst: (
		run: (action: SelectionActionId) => boolean
	) => (action: SelectionActionId) => boolean;
	/** The cursor over the canvas while the transform is on, by what a press would take hold of; none while it is off. */
	cursors: Observable<string | undefined>;
	/**
	 * Listens to the area, the view and the keys that step back and forward;
	 * the cleanup ends a transform still on, keeping the outline.
	 */
	connect: () => () => void;
}>;

const createAreaTransform = (deps: Deps): AreaTransform => {
	const session = cell<Session | undefined>(undefined);
	const cursors = observable<string | undefined>(undefined);

	const scale = (): number => {
		const now = deps.view.get().scale;
		return now > 0 ? now : 1;
	};

	const draw = (): void => {
		const layer = deps.layer();
		if (layer !== null) drawSelectionBox(layer, session.current?.box, scale());
	};

	const place = (now: Session, matrix: Mat): void => {
		const home = sameMatrix(matrix, IDENTITY);
		const placed = home ? undefined : placeOutline(now.outline, matrix);
		const shown = placed === undefined ? now.original : { ...now.original, path: placed.path };
		const box = placed === undefined ? now.home : (placed.box ?? now.box);
		session.current = { ...now, matrix, box, shown };
		deps.region.set(shown);
		draw();
	};

	const stepped = (now: Session, before: Mat): Session =>
		sameMatrix(now.matrix, before) ? now : { ...now, back: [...now.back, before], forward: [] };

	const stop = (): void => {
		session.current = undefined;
		deps.transforming.set(false);
		cursors.set(undefined);
		draw();
	};

	const transformable = (): Region | undefined => {
		const region = deps.region.get();
		return region === undefined || region.inverted ? undefined : region;
	};

	const start = (): boolean => {
		if (session.current !== undefined || transformable() === undefined) return false;
		deps.abandon();
		const region = transformable();
		if (region === undefined) return false;
		const outline = areaPolygons(region.path);
		const home = placeOutline(outline, IDENTITY).box;
		if (home === undefined) return false;
		session.current = {
			original: region,
			outline,
			home,
			matrix: IDENTITY,
			box: home,
			shown: region,
			back: [],
			forward: [],
			drag: undefined,
		};
		deps.transforming.set(true);
		cursors.set('default');
		draw();
		return true;
	};

	const apply = (): boolean => {
		if (session.current === undefined) return false;
		deps.abandon();
		stop();
		return true;
	};

	const cancel = (): boolean => {
		const now = session.current;
		if (now === undefined) return false;
		deps.abandon();
		stop();
		deps.region.set(now.original);
		return true;
	};

	const dragTo = (sample: PointerSample): void => {
		const now = session.current;
		if (now?.drag === undefined) return;
		const delta = gripMatrix(now.drag, pointOf(sample), sample, scale());
		place(now, multiply(delta, now.drag.start));
	};

	const behavior: ToolBehavior = {
		begin: (_context, sample) => {
			const now = session.current;
			if (now === undefined) return;
			const from = pointOf(sample);
			const grip = gripAt(now.box, from, scale());
			session.current = { ...now, drag: { grip, from, box: now.box, start: now.matrix } };
			cursors.set(GRIP_CURSORS[grip]);
		},
		move: (_context, sample) => {
			dragTo(sample);
		},
		end: (_context, sample) => {
			dragTo(sample);
			const now = session.current;
			if (now?.drag === undefined) return;
			session.current = { ...stepped(now, now.drag.start), drag: undefined };
		},
		cancel: () => {
			const now = session.current;
			if (now?.drag === undefined) return;
			place({ ...now, drag: undefined }, now.drag.start);
		},
		hover: (_context, sample) => {
			const now = session.current;
			if (now !== undefined)
				cursors.set(GRIP_CURSORS[gripAt(now.box, pointOf(sample), scale())]);
		},
	};

	const nudge = (now: Session, by: readonly [number, number]): void => {
		if (now.drag !== undefined) return;
		place(
			{ ...now, back: [...now.back, now.matrix], forward: [] },
			multiply(translate(by[0], by[1]), now.matrix)
		);
	};

	const key = (event: KeyboardEvent, pressed: Node | null): boolean => {
		const now = session.current;
		if (now === undefined) return false;
		if (event.key === 'Escape') {
			if (event.defaultPrevented || isTyping(event.target)) return false;
			event.preventDefault();
			cancel();
			return true;
		}
		if (event.defaultPrevented) return false;
		if (isCommitKey(event, pressed)) {
			event.preventDefault();
			apply();
			return true;
		}
		const by = nudgeFor(event);
		if (by === undefined) return false;
		event.preventDefault();
		nudge(now, by);
		return true;
	};

	const undo = (): boolean => {
		const now = session.current;
		if (now === undefined) return false;
		const to = now.back.at(-1);
		if (now.drag !== undefined || to === undefined) return true;
		place({ ...now, back: now.back.slice(0, -1), forward: [...now.forward, now.matrix] }, to);
		return true;
	};

	const redo = (): boolean => {
		const now = session.current;
		if (now === undefined) return false;
		const to = now.forward.at(-1);
		if (now.drag !== undefined || to === undefined) return true;
		place({ ...now, forward: now.forward.slice(0, -1), back: [...now.back, now.matrix] }, to);
		return true;
	};

	const STEPS: Readonly<Partial<Record<string, () => boolean>>> = { undo, redo };

	const connect = (): (() => void) => {
		if (session.current === undefined) deps.transforming.set(false);
		const offRegion = deps.region.subscribe(() => {
			const now = session.current;
			if (now !== undefined && deps.region.get() !== now.shown) stop();
		});
		const offView = deps.view.subscribe(() => {
			if (session.current !== undefined) draw();
		});
		const onKey = (event: KeyboardEvent) => {
			if (
				session.current === undefined ||
				event.defaultPrevented ||
				covered() ||
				areShortcutsSuspended()
			) {
				return;
			}
			const step = STEPS[editActionFor(event, IS_MAC) ?? ''];
			if (step?.() === true) event.preventDefault();
		};
		window.addEventListener('keydown', onKey, true);
		return () => {
			offRegion();
			offView();
			window.removeEventListener('keydown', onKey, true);
			if (session.current !== undefined) stop();
		};
	};

	return {
		start,
		apply,
		cancel,
		active: () => session.current !== undefined,
		behavior,
		key,
		undo,
		redo,
		applyingFirst: (run) => (action) => {
			if (!OWN_ACTIONS.has(action)) apply();
			return run(action);
		},
		cursors,
		connect,
	};
};

type HookDeps = Omit<Deps, 'region' | 'transforming'> &
	Readonly<{ selection: ViewportSelection; toolId: ToolId; layerId: string | undefined }>;

/**
 * The viewport's transform, made once and connected while the viewport is
 * up, with the cursor it asks for now. A new tool in hand or another layer
 * made active applies it, as the area outlives both. A hook in name only
 * for what it is given, which may reach the viewport's refs: nothing here
 * reads one while rendering.
 */
export const useAreaTransform = ({
	selection,
	view,
	layer,
	abandon,
	toolId,
	layerId,
}: HookDeps): AreaTransform & Readonly<{ cursor: string | undefined }> => {
	const [machine] = useState(() =>
		createAreaTransform({
			region: selection.region,
			transforming: selection.transforming,
			view,
			layer,
			abandon,
		})
	);
	const subscribe = useCallback(
		(changed: () => void) => {
			const off = machine.cursors.subscribe(changed);
			const stop = machine.connect();
			return () => {
				off();
				stop();
			};
		},
		[machine]
	);
	const cursor = useSyncExternalStore(subscribe, machine.cursors.get);
	useEffect(() => {
		machine.apply();
	}, [machine, toolId, layerId]);
	return { ...machine, cursor };
};
