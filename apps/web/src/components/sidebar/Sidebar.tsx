import { ROOT } from '@skysa/storage';
import { useRouterState } from '@tanstack/react-router';
import { useState } from 'react';

import { t } from '../../i18n/t.js';
import type { DeletedFolder } from '../../store/folders.js';
import { useFolderTree } from '../../store/hooks.js';
import { AccountPanel, returnPath } from '../account/AccountPanel.js';
import { SourcePanel } from '../sources/SourcePanel.js';
import { FolderTree } from './FolderTree.js';

/**
 * The library's first column: the sources at its top (`SourcePanel`), with the
 * account panel of the one showing under them, and then the folders of that
 * source as a tree (`FolderTree`), under "All drawings" for every drawing in
 * it.
 *
 * Wherever the library is, so are the sources: the first column of the
 * library on a wide window, the drawer from the editor's top bar while a
 * drawing is open, and the screen before the drawing on a phone.
 */
export const Sidebar = ({
	folderPath,
	enterCode,
	onOpen,
	onFolderDeleted,
}: Readonly<{
	folderPath: string;
	/** How many times the app's URL has asked for the code field (`useEnterCode`). */
	enterCode?: number;
	onOpen: (path: string) => void;
	/** A folder deleted, for the notice that offers it back (`useUndoDelete`). */
	onFolderDeleted?: (deleted: DeletedFolder) => void;
}>) => {
	const tree = useFolderTree();
	const [adding, setAdding] = useState(false);
	// Back to exactly here from the provider's consent page, minus the outcome
	// of any connect before this one.
	const returnTo = returnPath(useRouterState({ select: (state) => state.location.href }));

	return (
		<div className="sidebar">
			<SourcePanel
				returnTo={returnTo}
				{...(enterCode === undefined ? {} : { enterCode })}
				account={(slot) => <AccountPanel slot={slot} />}
			/>
			<nav className="folder-nav" aria-label={t('shell.panes.folders')}>
				<FolderTree
					tree={tree ?? []}
					folderPath={folderPath}
					onOpen={onOpen}
					onDeleted={(deleted) => onFolderDeleted?.(deleted)}
					adding={adding}
					onAdding={setAdding}
					root={(drop) => (
						<li>
							<div
								className="folder-item"
								data-drop={drop.over || undefined}
								onDragOver={drop.onDragOver}
								onDragLeave={drop.onDragLeave}
								onDrop={drop.onDrop}
							>
								<button
									type="button"
									className="folder-row"
									data-path={ROOT}
									aria-current={folderPath === ROOT ? 'page' : undefined}
									onClick={() => onOpen(ROOT)}
								>
									<span className="folder-row-name">{t('folders.all')}</span>
								</button>
							</div>
						</li>
					)}
				/>
			</nav>
		</div>
	);
};
