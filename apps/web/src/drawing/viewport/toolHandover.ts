import { useLatest } from '@skysa/client';
import { useEffect, useRef } from 'react';

import type { Handover, ToolBehavior, ToolContext, ToolId, ToolOptions } from '../tools/types.js';

type InHand = Readonly<{ behavior: ToolBehavior; context: ToolContext }>;

type Request = Readonly<{ id: ToolId; handover: Handover | undefined }>;

type Deps = Readonly<{
	toolId: ToolId;
	options: ToolOptions;
	onTool: ((id: ToolId) => void) | undefined;
	inHand: () => InHand | undefined;
	keep: (inHand: InHand) => void;
}>;

export type ToolHandover = Readonly<{
	/** `ToolContext.useTool`; none without a frame to ask. */
	useTool: ToolContext['useTool'];
	/**
	 * The tool changed, and the one before was put down: the one now in hand
	 * is given what it was asked for with, if it was. For the viewport's own
	 * effect for a change of tool, after it put the last one down.
	 */
	arrived: () => void;
	/** A press began: a tool asked for that the frame never put in hand is no longer wanted. */
	forget: () => void;
}>;

export const useToolHandover = ({ toolId, options, onTool, inHand, keep }: Deps): ToolHandover => {
	const requested = useRef<Request | undefined>(undefined);

	const hand = (asked: Request): void => {
		const now = inHand();
		if (now === undefined) return;
		keep(now);
		if (asked.handover !== undefined) now.behavior.edit?.(now.context, asked.handover);
	};

	const told = useRef(options);
	const tell = useLatest(() => {
		const now = inHand();
		now?.behavior.optionsChanged?.(now.context);
	});
	useEffect(() => {
		if (told.current === options) return;
		told.current = options;
		tell()();
	}, [options, tell]);

	return {
		useTool:
			onTool === undefined
				? undefined
				: (id, handover) => {
						const asked = { id, handover };
						if (id === toolId) {
							hand(asked);
							return;
						}
						requested.current = asked;
						onTool(id);
					},
		arrived: () => {
			const asked = requested.current;
			requested.current = undefined;
			if (asked?.id === toolId) hand(asked);
		},
		forget: () => {
			requested.current = undefined;
		},
	};
};
