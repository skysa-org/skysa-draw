import { cell } from '@skysa/storage';

import type { Command } from './model.js';

/** What the history may keep, in bytes, before it lets the oldest step go. */
export const HISTORY_BYTES = 256 * 1024 * 1024;

type History = Readonly<{
	push: (command: Command) => void;
	undo: () => Command | undefined;
	redo: () => Command | undefined;
	canUndo: () => boolean;
	canRedo: () => boolean;
	atOrigin: () => boolean;
}>;

export const createHistory = (limitBytes: number = HISTORY_BYTES): History => {
	const done = cell<readonly Command[]>([]);
	const undone = cell<readonly Command[]>([]);
	const kept = cell(0);
	const evicted = cell(false);

	const evict = (): void => {
		if (kept.current <= limitBytes) return;
		const dropped = cell(0);
		const firstKept = done.current.findIndex((command) => {
			if (kept.current - dropped.current <= limitBytes) return true;
			dropped.current += command.bytes;
			return false;
		});
		const from = Math.min(
			firstKept === -1 ? done.current.length : firstKept,
			done.current.length - 1
		);
		if (from <= 0) return;
		const gone = done.current.slice(0, from);
		done.current = done.current.slice(from);
		kept.current -= gone.reduce((total, command) => total + command.bytes, 0);
		evicted.current = true;
	};

	return {
		push: (command) => {
			undone.current = [];
			done.current = [...done.current, command];
			kept.current += command.bytes;
			evict();
		},
		undo: () => {
			const command = done.current.at(-1);
			if (command === undefined) return undefined;
			done.current = done.current.slice(0, -1);
			undone.current = [command, ...undone.current];
			kept.current -= command.bytes;
			return command;
		},
		redo: () => {
			const [command, ...rest] = undone.current;
			if (command === undefined) return undefined;
			undone.current = rest;
			done.current = [...done.current, command];
			kept.current += command.bytes;
			return command;
		},
		canUndo: () => done.current.length > 0,
		canRedo: () => undone.current.length > 0,
		atOrigin: () => !evicted.current && done.current.length === 0,
	};
};
