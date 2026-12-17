import { ROOT } from '@skysa/storage';
import { type ReactNode, type RefObject, useEffect, useId, useRef, useState } from 'react';
import { flushSync } from 'react-dom';

import { appShortcutFor } from '../../drawing/keys.js';
import { IS_MAC } from '../../drawing/viewport/pointer.js';
import { useFocusOnMount } from '../../hooks/useFocusOnMount.js';
import { t } from '../../i18n/t.js';
import type { ConnectedSource } from '../../store/connection.js';
import { ProviderIcon, sourceKind } from '../sources/ProviderIcon.js';
import { sourceLabel } from '../sources/SourceName.js';
import { IconButton } from '../ui/IconButton.js';
import { ChevronDownIcon, CloseIcon, DisclosureIcon, SearchIcon } from '../ui/icons.js';
import { useEscape } from '../ui/useEscape.js';
import { useFocusReturn } from '../ui/useFocusReturn.js';

/** What a step of the bar opens under it: the sources, or the folders as a tree. */
export type LibraryPane = 'sources' | 'folders';

/** What the bar hands the search field it draws: where its cursor is, and how it is put away. */
export type SearchControls = Readonly<{
	fieldRef: RefObject<HTMLInputElement | null>;
	/** After Escape has emptied the field, or a drawing was chosen. */
	onDismiss: () => void;
}>;

/** Where the user is, as a step of the bar says it: the source, by its name and its mark. */
export type PathSource = Readonly<{
	source: ConnectedSource;
	name: string;
	/** It needs connecting again: a red dot on its mark, and said in its name. */
	reconnect: boolean;
}>;

const folderWords = (folderPath: string): string =>
	folderPath === ROOT ? t('folders.all') : folderPath;

const Step = ({
	pane,
	label,
	words,
	icon,
	panel,
	controls,
	onPanel,
}: Readonly<{
	pane: LibraryPane;
	label: string;
	words: string;
	icon?: ReactNode;
	panel: LibraryPane | null;
	controls: string;
	onPanel: (panel: LibraryPane | null) => void;
}>) => (
	<button
		type="button"
		className="path-step"
		data-pane={pane}
		aria-label={label}
		aria-expanded={panel === pane}
		{...(panel === pane ? { 'aria-controls': controls } : {})}
		title={words}
		onClick={() => {
			onPanel(panel === pane ? null : pane);
		}}
	>
		{icon}
		<span className="path-step-words">{words}</span>
		<ChevronDownIcon size={16} className="path-step-chevron" />
	</button>
);

const Between = () => (
	<span className="path-between" aria-hidden="true">
		<DisclosureIcon open={false} size={16} />
	</span>
);

/**
 * The library's bar where there is no room for the sources as tabs: on a
 * compact or medium window, and in the editor's drawer on every size
 * (docs/ARCHITECTURE.md §7, "The interface"; docs/decisions/0009-the-sources-bar.md).
 * Ported from skysa-notes' `components/shell/CompactBar.tsx` (at 2e8d6a3),
 * where the sources, the notebooks and the notes are each a dropdown.
 *
 * Where the user is, a step at a time: the source › the folder › the drawing
 * open, if one is. The source's step opens the sources (`SourcePanel`, with
 * the account panel of the one showing), and the folder's the folders as a
 * tree (`Sidebar`), each under the bar over what is there, one at a time, the
 * same components the expanded library shows as its first column. The
 * drawing's step only says which: the list under the bar is where another
 * is chosen.
 *
 * A step opens its panel and the next press of it puts the panel away, as
 * Escape inside it does; the frame puts it away once it has done its work, a
 * source shown or a folder opened (`Library`). The focus goes into a panel as
 * it opens and back to its step as Escape puts it away.
 *
 * The search is the bar's last step, a button that takes the whole bar for the
 * field, with a button to put it back; or, where the frame says there is room
 * (`searchBeside`), the field itself at the bar's end. `searchWanted` is
 * `Mod+Shift+F`, heard by the screen (`useSearchKey`): the field comes and
 * takes the cursor, and `onSearchTaken` says so.
 */
export const PathBar = ({
	source,
	folderPath,
	drawing,
	panel,
	onPanel,
	panels,
	search,
	searchBeside = false,
	searchWanted = false,
	onSearchTaken,
}: Readonly<{
	source: PathSource | undefined;
	folderPath: string;
	drawing?: string | undefined;
	panel: LibraryPane | null;
	onPanel: (panel: LibraryPane | null) => void;
	panels: Readonly<Record<LibraryPane, ReactNode>>;
	search: (controls: SearchControls) => ReactNode;
	searchBeside?: boolean;
	searchWanted?: boolean;
	onSearchTaken?: () => void;
}>) => {
	const id = useId();
	const frame = useRef<HTMLDivElement>(null);
	const drop = useRef<HTMLDivElement>(null);
	const fieldRef = useRef<HTMLInputElement>(null);
	const searchButton = useRef<HTMLButtonElement>(null);
	const [searchOpen, setSearchOpen] = useState(false);
	const searching = searchBeside || searchOpen;

	if (searchWanted && !searchOpen && !searchBeside) setSearchOpen(true);
	useEffect(() => {
		if (!searchWanted) return;
		onPanel(null);
		fieldRef.current?.focus();
		onSearchTaken?.();
	}, [searchWanted, onSearchTaken, onPanel]);

	useFocusOnMount(fieldRef, { enabled: searchOpen });

	const openStep = () =>
		frame.current?.querySelector<HTMLElement>(`.path-step[data-pane='${panel}']`);

	useFocusReturn({ enabled: panel !== null, on: panel, from: openStep, onlyIfLost: true });
	useFocusOnMount(drop, { enabled: panel !== null, on: panel });

	useEscape(
		'body',
		() => {
			onPanel(null);
			openStep()?.focus();
		},
		{
			enabled: panel !== null,
			inside: drop,
		}
	);

	const closeSearch = () => {
		flushSync(() => {
			setSearchOpen(false);
		});
		searchButton.current?.focus();
	};

	const field = (
		<div className="path-search">
			{search({
				fieldRef,
				onDismiss: () => {
					if (!searchBeside) closeSearch();
				},
			})}
		</div>
	);

	const sourceWords =
		source === undefined ? '' : sourceLabel(source.source, source.name, source.reconnect);
	const folder = folderWords(folderPath);

	const steps = (
		<>
			<Step
				pane="sources"
				label={t('shell.bar.source', { value: sourceWords })}
				words={source?.name ?? ''}
				icon={
					source === undefined ? undefined : (
						<ProviderIcon kind={sourceKind(source.source)} alert={source.reconnect} />
					)
				}
				panel={panel}
				controls={`${id}-panel`}
				onPanel={onPanel}
			/>
			<Between />
			<Step
				pane="folders"
				label={t('shell.bar.folder', { value: folder })}
				words={folder}
				panel={panel}
				controls={`${id}-panel`}
				onPanel={onPanel}
			/>
			{drawing !== undefined && (
				<>
					<Between />
					<span className="path-step path-step-still" title={drawing}>
						<span className="path-step-words">{drawing}</span>
					</span>
				</>
			)}
		</>
	);

	return (
		<div className="path-frame" ref={frame}>
			<nav className="path-bar" aria-label={t('shell.bar.label')}>
				{searchOpen && !searchBeside ? (
					<>
						{field}
						<IconButton
							icon={<CloseIcon />}
							label={t('shell.bar.closeSearch')}
							onClick={closeSearch}
						/>
					</>
				) : (
					<>
						<div className="path-steps">{steps}</div>
						{searching ? (
							field
						) : (
							<IconButton
								ref={searchButton}
								icon={<SearchIcon />}
								label={t('shell.bar.search')}
								shortcut={appShortcutFor('search', IS_MAC)}
								onClick={() => {
									onPanel(null);
									setSearchOpen(true);
								}}
							/>
						)}
					</>
				)}
			</nav>
			{panel !== null && (
				<div
					ref={drop}
					id={`${id}-panel`}
					className="path-panel"
					data-pane={panel}
					tabIndex={-1}
				>
					{panels[panel]}
				</div>
			)}
		</div>
	);
};
