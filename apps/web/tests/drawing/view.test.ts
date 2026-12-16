import { describe, expect, it } from 'vitest';

import { viewScale } from '../../src/drawing/tools/common/view.js';
import type { ToolContext } from '../../src/drawing/tools/types.js';

/** The screen's pixels per user unit, as a tool reads it (`tools/common/view.ts`). */

const at = (scale: number): ToolContext => ({ viewport: { scale } }) as unknown as ToolContext;

describe('viewScale', () => {
	it("is the view's scale", () => {
		expect(viewScale(at(2.5))).toBe(2.5);
	});

	it('is 1 where the view has not said', () => {
		[0, -1, Number.NaN, Number.POSITIVE_INFINITY].forEach((scale) => {
			expect(viewScale(at(scale))).toBe(1);
		});
	});
});
