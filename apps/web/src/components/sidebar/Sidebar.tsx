import { ROOT } from '@skysa/storage';
import { type ReactNode, useState } from 'react';

import { t } from '../../i18n/t.js';
import type { DeletedFolder } from '../../store/folders.js';
import { useFolderTree } from '../../store/hooks.js';
import { FolderTree } from './FolderTree.js';

/**
 * The folders of the source showing, as a tree (`FolderTree`), under "All
 * drawings" for every drawing in it, with what the frame puts over them
 * (`head`): on an expanded window, the first column of the library, the
 * account panel of the source showing at its top, whose tab is across the top
 * (`SourceTabs`); elsewhere, and in the editor's drawer, what the path bar's
 * folder opens (`PathBar`), with nothing over it (docs/decisions/0009-the-sources-bar.md).
 */
export const Sidebar = ({
	folderPath,
	head,
	onOpen,
	onFolderDeleted,
}: Readonly<{
	folderPath: string;
	/** What goes over the folders, where the frame puts something there. */
	head?: ReactNode;
	onOpen: (path: string) => void;
	/** A folder deleted, for the notice that offers it back (`useUndoDelete`). */
	onFolderDeleted?: (deleted: DeletedFolder) => void;
}>) => {
	const tree = useFolderTree();
	const [adding, setAdding] = useState(false);

	return (
		<div className="sidebar">
			{head}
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
