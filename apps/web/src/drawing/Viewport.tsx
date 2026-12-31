import { useLatest } from '@skysa/client';
import type { DrawingSize } from '@skysa/draw-core';
import { cell } from '@skysa/storage';
import {
	type PointerEvent as ReactPointerEvent,
	useCallback,
	useEffect,
	useImperativeHandle,
	useMemo,
	useRef,
	useState,
	useSyncExternalStore,
} from 'react';

import { ContextMenu } from '../components/ui/ContextMenu.js';
import { areShortcutsSuspended } from '../components/ui/modalState.js';
import { useListener } from '../hooks/useListener.js';
import { t } from '../i18n/t.js';
import { parseViewBox } from './document/crop.js';
import type { EditorDocument, LayerInfo } from './document/model.js';
import { type EditAction, editActionFor, isHandKey, isTyping, nudgeFor } from './keys.js';
import {
	SELECTION_TOOLS,
	type SelectionActionId,
	selectionActions,
	selectionModeOf,
} from './selectionActions.js';
import { arrange } from './tools/common/arrange.js';
import { handBehavior } from './tools/common/hand.js';
import { layersMove } from './tools/common/layersMove.js';
import { behaviorFor, notAvailableMessage } from './tools/index.js';
import type { PointerSample, ToolBehavior, ToolContext } from './tools/types.js';
import { measureOf } from './tools/vector/measure.js';
import type { ViewportHandle, ViewportProps } from './types.js';
import { useAreaTransform } from './viewport/areaTransform.js';
import { isLongPress, keyboardPoint, useCanvasMenu } from './viewport/canvasMenu.js';
import { chosenLayersIn, keepsChoice, nudgeWith } from './viewport/chosenLayers.js';
import { createToolContext, NO_SELECTION } from './viewport/context.js';
import {
	type GestureEffect,
	type GestureEvent,
	gestureReducer,
	type GestureState,
	INITIAL_GESTURE,
} from './viewport/gestures.js';
import { sizeOf, useHeldView } from './viewport/heldView.js';
import { layerExtentIn } from './viewport/layerExtent.js';
import { LiveCanvas } from './viewport/LiveCanvas.js';
import { IS_MAC, pointerTypeOf, sampleFrom } from './viewport/pointer.js';
import { usePointerPressed } from './viewport/pointerPressed.js';
import { useSelectionCommands } from './viewport/selectionCommands.js';
import { useSelectionFollows } from './viewport/selectionFollows.js';
import { useSelectionShown } from './viewport/selectionShown.js';
import { createViewportSelection, useSelectionFacts } from './viewport/selectionState.js';
import { shadowOf } from './viewport/shadow.js';
import { StageCover, useCover } from './viewport/StageCover.js';
import { StageMarks } from './viewport/StageMarks.js';
import { useToolHandover } from './viewport/toolHandover.js';
import {
	actualSizeView,
	checkerSize,
	fitView,
	panBy,
	stageTransform,
	toUser,
	type ViewBox,
	ZOOM_STEP,
	zoomAbout,
} from './viewport/transform.js';
import { useWheel } from './viewport/wheel.js';

const SELECTION_KEYS: Readonly<Partial<Record<EditAction, SelectionActionId>>> = {
	delete: 'delete',
	selectAll: 'selectAll',
	deselect: 'deselect',
	selectInverse: 'selectInverse',
	feather: 'feather',
	layerViaCut: 'layerViaCut',
	fillArea: 'fill',
	fillAreaStroke: 'fillWithStroke',
	fillDialog: 'fillDialog',
};

type Stroke = Readonly<{
	pointerId: number;
	behavior: ToolBehavior;
	context: ToolContext;
	giveBack?: () => void;
}>;

type Fitted = Readonly<{ document: EditorDocument; box: ViewBox }>;

const measurable = (size: DrawingSize): boolean => size.width > 0 && size.height > 0;

const gestureEvent = (type: GestureEvent['type'], event: PointerEvent): GestureEvent => ({
	type,
	id: event.pointerId,
	x: event.clientX,
	y: event.clientY,
	time: event.timeStamp,
	pointerType: pointerTypeOf(event.pointerType),
});

const samplesOf = (event: PointerEvent): readonly PointerEvent[] => {
	const bundled = (event as Partial<Pick<PointerEvent, 'getCoalescedEvents'>>).getCoalescedEvents;
	const coalesced = bundled === undefined ? [] : event.getCoalescedEvents();
	return coalesced.length > 0 ? coalesced : [event];
};

const capture = (element: Element, pointerId: number): void => {
	(element as Partial<Pick<Element, 'setPointerCapture'>>).setPointerCapture?.(pointerId);
};

const startsStroke = (event: PointerEvent, gesture: GestureState): boolean =>
	event.button === 0 &&
	!(IS_MAC && event.ctrlKey && event.pointerType === 'mouse') &&
	(event.pointerType !== 'touch' || gesture.mode === 'stroke');

export const Viewport = ({
	document,
	tool,
	options,
	layerId,
	selectedLayerIds,
	selection,
	onColor,
	onNotify,
	onScale,
	onActivateLayer,
	onSelectLayers,
	onFill,
	onModify,
	onTool,
	onOptions,
	ref,
}: ViewportProps) => {
	const region = useRef<HTMLDivElement>(null);
	const mount = useRef<HTMLDivElement>(null);
	const overlay = useRef<SVGSVGElement>(null);
	const transformed = useRef<SVGSVGElement>(null);
	const screen = useRef<HTMLCanvasElement>(null);
	const { host: covered, lift, putBack } = useCover(document.root, mount, screen);
	const stroke = useRef<Stroke | undefined>(undefined);
	const lastStroke = useRef<Omit<Stroke, 'pointerId'> | undefined>(undefined);
	const gesture = useRef<GestureState>(INITIAL_GESTURE);
	const fitted = useRef<Fitted | undefined>(undefined);
	const [ownSelection] = useState(createViewportSelection);
	const held = selection ?? ownSelection;
	const { region: regions, elements: selections } = held;
	const [spaceHeld, setSpaceHeld] = useState(false);
	const pointerPressed = usePointerPressed();
	const snapshot = useSyncExternalStore(document.subscribe, document.snapshot);
	const facts = useSelectionFacts(held, snapshot, layerId);
	const area = facts.region;

	const viewBoxAttribute = document.root.getAttribute('viewBox');
	const { width, height } = snapshot.size;
	const box = useMemo<ViewBox>(
		() => parseViewBox(viewBoxAttribute) ?? { x: 0, y: 0, width, height },
		[viewBoxAttribute, width, height]
	);
	const views = useHeldView(region, box);
	const tellScale = useCallback(
		(changed: () => void) => {
			const told = cell(Number.NaN);
			const tell = () => {
				const { scale } = views.get();
				if (scale === told.current) return;
				told.current = scale;
				onScale?.(scale);
			};
			tell();
			const offView = views.subscribe(changed);
			const offScale = views.subscribe(tell);
			return () => {
				offView();
				offScale();
			};
		},
		[views, onScale]
	);
	const view = useSyncExternalStore(tellScale, views.get);

	const measure = useCallback((): DrawingSize => sizeOf(region.current), []);
	const fit = useCallback(() => {
		views.set(panBy(fitView(box, measure()), -box.x, -box.y));
	}, [box, measure, views]);
	const actualSize = useCallback(() => {
		views.set(panBy(actualSizeView(box, measure()), -box.x, -box.y));
	}, [box, measure, views]);
	const zoomStep = useCallback(
		(factor: number) => {
			const size = measure();
			const current = views.get();
			const [x, y] = toUser(current, size.width / 2, size.height / 2);
			views.set(zoomAbout(current, factor, x, y));
		},
		[measure, views]
	);
	const zoomIn = useCallback(() => zoomStep(ZOOM_STEP), [zoomStep]);
	const zoomOut = useCallback(() => zoomStep(1 / ZOOM_STEP), [zoomStep]);

	const cancelStroke = useCallback(() => {
		const current = stroke.current;
		if (current === undefined) return;
		stroke.current = undefined;
		current.behavior.cancel(current.context);
		overlay.current?.replaceChildren();
		current.giveBack?.();
	}, []);

	const toolId = tool.id;
	const chosen = chosenLayersIn(document.root, selectedLayerIds);
	const together = toolId === 'select' && chosen.length > 1;
	const transform = useAreaTransform({
		selection: held,
		view: views,
		layer: () => transformed.current,
		abandon: cancelStroke,
		toolId,
		layerId,
	});
	const canvasBehavior = (kind: LayerInfo['kind'] | undefined, chosenToo = together) => {
		if (transform.active()) return transform.behavior;
		return chosenToo ? layersMove : behaviorFor(tool, kind);
	};

	const clearOverlay = useCallback(() => {
		if (stroke.current === undefined) overlay.current?.replaceChildren();
	}, []);

	const mounted = useCallback(
		(host: HTMLDivElement) => {
			mount.current = host;
			shadowOf(host).appendChild(document.root);
			return () => {
				putBack();
				document.root.remove();
				mount.current = null;
			};
		},
		[document, putBack]
	);

	useEffect(() => {
		regions.set(undefined);
	}, [document, regions]);

	const fitOnce = useLatest(() => {
		const done = fitted.current;
		if (done?.document === document && done.box === box) return;
		fit();
		if (measurable(measure())) fitted.current = { document, box };
	});
	useEffect(() => {
		fitOnce()();
	}, [document, box, fitOnce]);

	const handover = useToolHandover({
		toolId,
		options,
		onTool,
		inHand: () => {
			const behavior = behaviorFor(tool, activeLayer()?.kind);
			const context = toolContext();
			return behavior === undefined || context === undefined
				? undefined
				: { behavior, context };
		},
		keep: ({ behavior, context }) => {
			lastStroke.current = { behavior, context };
		},
	});
	const arrive = useLatest(() => {
		handover.arrived();
	});
	useEffect(() => {
		const last = lastStroke.current;
		lastStroke.current = undefined;
		if (stroke.current === undefined) last?.behavior.cancel(last.context);
		cancelStroke();
		overlay.current?.replaceChildren();
		if (!SELECTION_TOOLS.has(toolId)) selections.set(NO_SELECTION);
		arrive()();
	}, [toolId, cancelStroke, selections, arrive]);

	useSelectionFollows({
		document,
		snapshot,
		layerId,
		together,
		selection: selections,
		overlay,
		clearOverlay,
	});

	const sized = useCallback(
		(element: HTMLDivElement) => {
			const canvas = screen.current;
			if (canvas === null) return () => undefined;
			const resize = () => {
				const ratio = window.devicePixelRatio;
				const nextWidth = Math.round(element.clientWidth * ratio);
				const nextHeight = Math.round(element.clientHeight * ratio);
				if (canvas.width !== nextWidth) canvas.width = nextWidth;
				if (canvas.height !== nextHeight) canvas.height = nextHeight;
				views.set(views.get());
				fitOnce()();
			};
			resize();
			if (typeof ResizeObserver !== 'function') return () => undefined;
			const observer = new ResizeObserver(resize);
			observer.observe(element);
			return () => {
				observer.disconnect();
			};
		},
		[views, fitOnce]
	);

	const wheeled = useWheel(views);

	const corner = (): Readonly<{ left: number; top: number }> => {
		const rect = region.current?.getBoundingClientRect();
		return { left: rect?.left ?? 0, top: rect?.top ?? 0 };
	};

	const sample = (event: PointerEvent) => sampleFrom(event, views.get(), corner(), IS_MAC);

	const activeLayer = () => snapshot.layers.find((layer) => layer.id === layerId);

	const toolContext = (layer = activeLayer(), layers = chosen): ToolContext | undefined => {
		if (overlay.current === null || screen.current === null || region.current === null) {
			return undefined;
		}
		return createToolContext({
			document,
			layer,
			layers,
			options,
			overlay: overlay.current,
			canvas: screen.current,
			pixelRatio: () => window.devicePixelRatio,
			paintsOn: lift,
			view: views,
			selection: selections,
			region: regions,
			host: region.current,
			fit,
			actualSize,
			setColor: onColor,
			notify: onNotify,
			useTool: handover.useTool,
			setOptions: onOptions,
		});
	};

	const commands = useSelectionCommands({
		document,
		layer: activeLayer(),
		canvas: box,
		toolId,
		together,
		selection: held,
		busy: () => stroke.current !== undefined,
		context: toolContext,
		overlay: () => overlay.current,
		notify: onNotify,
		activate: (id) => onActivateLayer?.(id),
		fill: onFill,
		modify: onModify,
		transform,
	});
	const perform = transform.applyingFirst(commands.run);
	useSelectionShown(selections, toolId, together, stroke, toolContext, snapshot.version);

	useImperativeHandle(ref, (): ViewportHandle => ({
		fit,
		actualSize,
		zoomIn,
		zoomOut,
		scale: view.scale,
		perform,
		fillArea: commands.fillWith,
		undo: transform.undo,
		redo: transform.redo,
		arrange: (arrangement) => {
			const context =
				stroke.current === undefined && !transform.active() ? toolContext() : undefined;
			if (context === undefined) return;
			void arrange(context, arrangement, options.alignTo, {
				extent: layerExtentIn(document),
				measure: measureOf,
			});
		},
	}));

	const selectionKey = (action: EditAction | undefined): boolean | undefined => {
		if (action === 'duplicate') {
			return perform(
				selectionModeOf(facts) === 'nothing' ? 'duplicateLayer' : 'layerViaCopy'
			);
		}
		const mapped = action === undefined ? undefined : SELECTION_KEYS[action];
		return mapped === undefined ? undefined : perform(mapped);
	};

	const onKeyDown = (event: KeyboardEvent) => {
		if (areShortcutsSuspended()) return;
		if (transform.key(event, pointerPressed())) return;
		const nudge = event.defaultPrevented || toolId !== 'select' ? undefined : nudgeFor(event);
		const nudging = nudge === undefined ? undefined : toolContext();
		const busy = stroke.current !== undefined;
		if (nudge !== undefined && nudging !== undefined && nudgeWith(nudging, nudge, busy)) {
			event.preventDefault();
			return;
		}
		const action = editActionFor(event, IS_MAC);
		if (action === 'escape') {
			if (stroke.current !== undefined) {
				cancelStroke();
				return;
			}
			if (!event.defaultPrevented && !isTyping(event.target)) regions.set(undefined);
			return;
		}
		if (event.defaultPrevented) return;
		const done = selectionKey(action);
		if (done !== undefined) {
			if (done || action === 'selectAll' || action === 'deselect') event.preventDefault();
			return;
		}
		if (!isHandKey(event, pointerPressed())) return;
		event.preventDefault();
		setSpaceHeld(true);
	};

	useListener('window', 'keydown', onKeyDown);
	useListener('window', 'keyup', (event) => {
		if (event.key === ' ') setSpaceHeld(false);
	});
	useListener('window', 'blur', () => {
		setSpaceHeld(false);
	});

	const applyEffect = (effect: GestureEffect) => {
		if (effect === 'cancelStroke') {
			cancelStroke();
			return;
		}
		if (effect === 'undo') {
			if (!transform.undo()) document.undo();
			return;
		}
		if (effect === 'redo') {
			if (!transform.redo()) document.redo();
			return;
		}
		const current = views.get();
		if ('pan' in effect) {
			views.set(panBy(current, effect.pan.dx / current.scale, effect.pan.dy / current.scale));
			return;
		}
		const { left, top } = corner();
		const [x, y] = toUser(current, effect.zoom.aboutX - left, effect.zoom.aboutY - top);
		views.set(zoomAbout(current, effect.zoom.factor, x, y));
	};

	const track = (type: GestureEvent['type'], event: PointerEvent): GestureState => {
		const { state, effects } = gestureReducer(gesture.current, gestureEvent(type, event));
		gesture.current = state;
		effects.forEach(applyEffect);
		return state;
	};

	const menu = useCanvasMenu({
		element: region,
		keyboardAt: () => {
			const rect = region.current?.getBoundingClientRect();
			const canvas = {
				left: rect?.left ?? 0,
				top: rect?.top ?? 0,
				width: rect?.width ?? 0,
				height: rect?.height ?? 0,
			};
			return keyboardPoint(canvas, views.get(), commands.center());
		},
		mayOpen: (event) => {
			const current = stroke.current;
			if (current === undefined) return true;
			if (!isLongPress(event, current.pointerId, gesture.current.still)) return false;
			cancelStroke();
			return true;
		},
	});
	const menuItems = selectionActions(facts, perform, IS_MAC);
	const { attach: attachMenu } = menu;
	const placed = useCallback(
		(element: HTMLDivElement) => {
			region.current = element;
			const offSize = sized(element);
			const offWheel = wheeled(element);
			const offMenu = attachMenu(element);
			return () => {
				offSize();
				offWheel();
				offMenu();
				region.current = null;
			};
		},
		[sized, wheeled, attachMenu]
	);

	const pickFor = (pressed: PointerSample): LayerInfo | undefined => {
		if (spaceHeld || transform.active() || onActivateLayer === undefined) return undefined;
		if (tool.pick === undefined) return undefined;
		const context = toolContext();
		const picked = context === undefined ? undefined : tool.pick(context, pressed);
		return picked?.id === layerId || keepsChoice(snapshot.layers, chosen, picked)
			? undefined
			: picked;
	};

	const giveBack = (active: string, selected: readonly string[]): void => {
		if (onSelectLayers === undefined) onActivateLayer?.(active);
		else onSelectLayers({ active, selected, anchor: active });
	};

	const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
		const native = event.nativeEvent;
		if (menu.dismissing()) return;
		handover.forget();
		if (stroke.current?.pointerId === native.pointerId) cancelStroke();
		const state = track('down', native);
		if (stroke.current !== undefined || !startsStroke(native, state)) return;
		const pressed = sample(native);
		const picked = pickFor(pressed);
		const layer = picked ?? activeLayer();
		const behavior = spaceHeld
			? handBehavior
			: canvasBehavior(layer?.kind, together && picked === undefined);
		if (behavior === undefined) {
			onNotify(notAvailableMessage(tool, layer?.kind) ?? t('layers.noneActive'));
			return;
		}
		const context = toolContext(layer, picked === undefined ? chosen : [picked.id]);
		if (context === undefined) return;
		const before = layerId;
		if (picked !== undefined) onActivateLayer?.(picked.id);
		capture(event.currentTarget, native.pointerId);
		behavior.begin(context, pressed);
		stroke.current = {
			pointerId: native.pointerId,
			behavior,
			context,
			...(picked === undefined || before === undefined
				? {}
				: { giveBack: () => giveBack(before, selectedLayerIds ?? [before]) }),
		};
		lastStroke.current = stroke.current;
	};

	const hover = (native: PointerEvent) => {
		if (spaceHeld || native.pointerType === 'touch' || native.buttons !== 0) return;
		const behavior = canvasBehavior(activeLayer()?.kind);
		if (behavior?.hover === undefined) return;
		const context = toolContext();
		if (context !== undefined) behavior.hover(context, sample(native));
	};

	const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
		const native = event.nativeEvent;
		track('move', native);
		const current = stroke.current;
		if (current === undefined) {
			hover(native);
			return;
		}
		if (current.pointerId !== native.pointerId) return;
		samplesOf(native).forEach((each) => {
			current.behavior.move(current.context, sample(each));
		});
	};

	const onPointerUp = (event: ReactPointerEvent<HTMLDivElement>) => {
		const native = event.nativeEvent;
		track('up', native);
		const current = stroke.current;
		if (current === undefined || current.pointerId !== native.pointerId) return;
		stroke.current = undefined;
		current.behavior.end(current.context, sample(native));
	};

	const onPointerCancel = (event: ReactPointerEvent<HTMLDivElement>) => {
		const native = event.nativeEvent;
		track('cancel', native);
		if (stroke.current?.pointerId === native.pointerId) cancelStroke();
	};

	const onLostPointerCapture = (event: ReactPointerEvent<HTMLDivElement>) => {
		if (stroke.current?.pointerId === event.nativeEvent.pointerId) cancelStroke();
	};

	const onPointerLeave = () => {
		const context = stroke.current === undefined ? toolContext() : undefined;
		if (context !== undefined) behaviorFor(tool, activeLayer()?.kind)?.leave?.(context);
	};

	const picks = tool.pick !== undefined && onActivateLayer !== undefined && options.autoSelect;
	const available = picks || behaviorFor(tool, activeLayer()?.kind) !== undefined;
	const movesArea =
		!together && toolId === 'select' && facts.layer?.kind === 'raster' && area !== undefined;
	const toolCursor = available
		? movesArea
			? 'move'
			: (tool.cursor ?? 'default')
		: 'not-allowed';
	const cursor = spaceHeld ? 'grab' : (transform.cursor ?? toolCursor);
	const ownCursor = !spaceHeld && transform.cursor === undefined && available;

	return (
		<>
			<div
				ref={placed}
				className="viewport"
				role="region"
				aria-label={t('editor.panes.canvas')}
				style={{ cursor }}
				data-tool-cursor={ownCursor ? '' : undefined}
				// eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- the canvas is where the keys act, so a keyboard user must reach it
				tabIndex={0}
				onPointerDown={onPointerDown}
				onPointerMove={onPointerMove}
				onPointerUp={onPointerUp}
				onPointerCancel={onPointerCancel}
				onLostPointerCapture={onLostPointerCapture}
				onPointerLeave={onPointerLeave}
			>
				<div
					className="viewport-stage"
					style={{
						transform: stageTransform(view, box),
						width: box.width,
						height: box.height,
					}}
				>
					<div className="viewport-paper" style={{ backgroundSize: checkerSize(view) }} />
					<div className="viewport-mount" ref={mounted} />
				</div>
				<LiveCanvas ref={screen} view={view} box={box} />
				<StageCover view={view} box={box} host={covered} />
				<StageMarks
					view={view}
					box={box}
					area={area}
					overlay={overlay}
					transformed={transformed}
				/>
			</div>
			<ContextMenu
				label={t('selection.menu')}
				items={menuItems}
				at={menu.at}
				onClose={menu.close}
			/>
		</>
	);
};
