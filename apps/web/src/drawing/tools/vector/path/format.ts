import type { Point } from '../../../geometry.js';
import { rounded } from '../../../numbers.js';
import { type Cubic, isLine, type PathData, segmentsOf, type Subpath } from './model.js';

const coords = (p: Point): string => `${rounded(p.x)} ${rounded(p.y)}`;

const segmentText = (c: Cubic): string =>
	isLine(c) ? `L ${coords(c[3])}` : `C ${coords(c[1])} ${coords(c[2])} ${coords(c[3])}`;

const subpathText = (subpath: Subpath): string => {
	const first = subpath.anchors[0];
	if (first === undefined) return '';
	const segments = segmentsOf(subpath);
	const closing = subpath.closed ? segments.at(-1) : undefined;
	const open = closing === undefined ? segments : segments.slice(0, -1);
	const end = closing === undefined ? [] : isLine(closing) ? ['Z'] : [segmentText(closing), 'Z'];
	return [`M ${coords(first.point)}`, ...open.map(segmentText), ...end].join(' ');
};

export const formatPath = (data: PathData): string =>
	data
		.map(subpathText)
		.filter((text) => text !== '')
		.join(' ');
