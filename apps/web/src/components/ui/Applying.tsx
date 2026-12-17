import { setTimer, sleep } from '@skysa/client';
import { cell } from '@skysa/storage';
import {
	createContext,
	type Dispatch,
	type ReactNode,
	type SetStateAction,
	useContext,
	useState,
} from 'react';
import { flushSync } from 'react-dom';

import { t } from '../../i18n/t.js';
import { framesDrawn, nextFrame } from '../../lib/timers.js';
import { Cover } from './Cover.js';

const SHOWN_AFTER_MS = 300;

const SHOWN_AT_LEAST_MS = 300;

const GIVEN_UP_AFTER_MS = 60_000;

const FRAME_AT_MOST_MS = 100;

/** Does `work` under the indicator, in `words`, or "Applying…"; settles as the work does. */
export type Apply = <T>(work: () => T | PromiseLike<T>, words?: string) => Promise<T>;

type Job = Readonly<{ id: number; words: string; heard: boolean }>;

const plainly: Apply = (work) => new Promise((resolve) => resolve(work()));

const ApplyingContext = createContext<Apply>(plainly);

const frameOrAtMost = (): Promise<void> =>
	new Promise((resolve) => {
		if (framesDrawn())
			nextFrame(() => {
				resolve();
			});
		setTimer(resolve, FRAME_AT_MOST_MS);
	});

const afterTwoFrames = (): Promise<void> => frameOrAtMost().then(frameOrAtMost);

const settledOrGivenUp = <T,>(work: Promise<T>): Promise<unknown> =>
	Promise.race([
		work.then(
			() => undefined,
			() => undefined
		),
		sleep(GIVEN_UP_AFTER_MS),
	]);

const holdFor = (elapsed: number): number => {
	const seen = elapsed - SHOWN_AFTER_MS;
	return seen < 0 ? 0 : Math.max(0, SHOWN_AT_LEAST_MS - seen);
};

const applier = (setJobs: Dispatch<SetStateAction<readonly Job[]>>): Apply => {
	const count = cell(0);
	return (work, words = t('ui.applying')) => {
		count.current += 1;
		const id = count.current;
		const began = Date.now();
		flushSync(() => setJobs((jobs) => [...jobs, { id, words, heard: false }]));
		const hear = () =>
			setJobs((jobs) => jobs.map((job) => (job.id === id ? { ...job, heard: true } : job)));
		const cancelHear = setTimer(hear, SHOWN_AFTER_MS);
		const done = afterTwoFrames().then(work);
		void settledOrGivenUp(done).then(() => {
			cancelHear();
			const close = () => setJobs((jobs) => jobs.filter((job) => job.id !== id));
			const hold = holdFor(Date.now() - began);
			if (hold === 0) {
				close();
				return;
			}
			hear();
			setTimer(close, hold);
		});
		return done;
	};
};

const Indicator = ({ words, heard }: Readonly<{ words: string; heard: string | undefined }>) => (
	<Cover className="applying" style={{ animationDelay: `${String(SHOWN_AFTER_MS)}ms` }}>
		<div className="applying-card" aria-hidden="true">
			<span>{words}</span>
			<span className="applying-bar" />
		</div>
		<p role="status" aria-live="polite" className="visually-hidden">
			{heard}
		</p>
	</Cover>
);

/**
 * Gives what is inside it `apply` (`useApply`), and shows the indicator while
 * any work it was given is under way: the frame's, around the drawing open.
 */
export const ApplyingProvider = ({ children }: Readonly<{ children: ReactNode }>) => {
	const [jobs, setJobs] = useState<readonly Job[]>([]);
	const [apply] = useState(() => applier(setJobs));
	const latest = jobs.at(-1);
	return (
		<ApplyingContext value={apply}>
			{children}
			{latest !== undefined && (
				<Indicator words={latest.words} heard={jobs.findLast((job) => job.heard)?.words} />
			)}
		</ApplyingContext>
	);
};

/** The `apply` of the provider around this, or the work done plainly where there is none. */
export const useApply = (): Apply => useContext(ApplyingContext);
