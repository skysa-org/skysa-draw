import { render } from '@testing-library/react';
import { type RefObject, useLayoutEffect } from 'react';
import { describe, expect, it } from 'vitest';

import { useLatest } from '../../src/hooks/useLatest.js';

type Seen = {
	layout: string[][];
	attached: string[][];
	cleanedUp: string[];
	cleanedUpLatest: string[];
};

const Child = ({
	value,
	latest,
	seen,
}: Readonly<{ value: string; latest: Readonly<RefObject<string>>; seen: Seen }>) => {
	useLayoutEffect(() => {
		seen.layout.push([value, latest.current]);
	}, [value, latest, seen]);
	const attach = (_element: HTMLDivElement) => {
		seen.attached.push([value, latest.current]);
		return () => undefined;
	};
	return <div ref={attach} />;
};

const Parent = ({ value, seen }: Readonly<{ value: string; seen: Seen }>) => {
	const latest = useLatest(value);
	useLayoutEffect(
		() => () => {
			seen.cleanedUp.push(value);
			seen.cleanedUpLatest.push(latest.current);
		},
		[value, latest, seen]
	);
	return <Child value={value} latest={latest} seen={seen} />;
};

const watch = (): Seen => ({ layout: [], attached: [], cleanedUp: [], cleanedUpLatest: [] });

describe('useLatest', () => {
	it("is the new value in a child's layout effect and ref callback of the same commit", () => {
		const seen = watch();
		const { rerender } = render(<Parent value="a" seen={seen} />);
		rerender(<Parent value="b" seen={seen} />);
		expect(seen.layout).toEqual([
			['a', 'a'],
			['b', 'b'],
		]);
		expect(seen.attached).toEqual([
			['a', 'a'],
			['b', 'b'],
		]);
	});

	it('is already the incoming value in a cleanup, which keeps its own closed-over value', () => {
		const seen = watch();
		const { rerender } = render(<Parent value="a" seen={seen} />);
		rerender(<Parent value="b" seen={seen} />);
		expect(seen.cleanedUp).toEqual(['a']);
		expect(seen.cleanedUpLatest).toEqual(['b']);
	});
});
