/** The Remove tool (docs/decisions/0004-the-interface.md): a stroke over what goes, made again from what is around it. */
export const remove = {
	command: 'Remove',
	working: 'Removing what you painted over…',
	stop: 'Stop',
	stopped: 'Remove was stopped, and the layer is as it was.',
	changed: 'The layer changed while Remove was working, so nothing was removed.',
	failed: 'What you painted over could not be made again from the picture around it, so the layer is as it was.',
	busy: 'The last change is still being made. Wait for it to finish, or stop it, before you paint again.',
} as const;
