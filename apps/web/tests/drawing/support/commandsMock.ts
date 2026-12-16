/**
 * The commands module to the contract the vector tools rely on: a command
 * whose `apply` runs the mutation on the layer found by id, and a loose
 * element wrapped in `layer-9`. A test mocks the module with it, as
 * `vi.mock('…/document/commands.js', () => import('./support/commandsMock.js'))`;
 * the `vi.mock` stays in the test, which Vitest hoists file by file. It imports
 * nothing of the app's, so the mock never waits on the module it stands for.
 */

export const editLayer = (
	id: string,
	label: string,
	mutate: (layer: SVGGraphicsElement) => void
) => ({
	label,
	bytes: 0,
	apply: (root: SVGSVGElement) => {
		const layer = root.ownerDocument.getElementById(id);
		if (layer !== null) mutate(layer as unknown as SVGGraphicsElement);
	},
	revert: () => undefined,
});

export const wrapLooseLayer = (root: SVGSVGElement, id: string) => ({
	id: 'layer-9',
	label: 'layers.wrap',
	bytes: 0,
	apply: () => {
		const loose = root.ownerDocument.getElementById(id);
		if (loose === null) return;
		const g = root.ownerDocument.createElementNS('http://www.w3.org/2000/svg', 'g');
		g.setAttribute('id', 'layer-9');
		loose.replaceWith(g);
		g.appendChild(loose);
	},
	revert: () => undefined,
});
