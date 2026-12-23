/** The Red eye tool (docs/decisions/0004-the-interface.md): a pupil a flash turned red, darkened. */
export const redEye = {
	command: 'Red eye',
	notFound: 'No red pupil was found there. Click the red of the eye, or drag a box around it.',
	outsideArea: 'The red there is outside the selection, so nothing was changed.',
} as const;
