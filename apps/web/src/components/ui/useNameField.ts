import {
	type ChangeEvent,
	type KeyboardEvent,
	type RefObject,
	useEffect,
	useRef,
	useState,
} from 'react';

/**
 * A name typed in place: a source's (`RenameField`), a folder's
 * (`FolderForms`), a drawing's title (`TopBar`) and a layer's
 * (`LayerNameField`). The field takes the focus with its text selected as it
 * appears, the way a prompt would, and Escape goes back on what was typed —
 * but not the Escape that ends an IME composition, which is the input
 * method's, not the field's.
 *
 * Each field keeps its own markup and its own way of answering: buttons, a
 * refusal, a length, a placeholder.
 */
export type NameField = Readonly<{
	element: RefObject<HTMLInputElement | null>;
	value: string;
	setValue: (value: string) => void;
	onChange: (event: ChangeEvent<HTMLInputElement>) => void;
	onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
	/**
	 * Whether this is the first answer since the last thing typed, marking it
	 * as given: the blur of a field going away with its row, after Enter or
	 * Escape had their say, is not an answer.
	 */
	settle: () => boolean;
}>;

export const useNameField = ({
	initial,
	onCancel,
	onEnter,
	takeFocus = true,
	stopKeys = 'escape',
}: Readonly<{
	initial: string;
	/** Escape, outside a composition. */
	onCancel: () => void;
	/** Enter, where the field is not in a form that hears it as a submit. */
	onEnter?: () => void;
	/** Focused, with its text selected, as it appears. */
	takeFocus?: boolean;
	/**
	 * Which keys stay the field's: Escape alone, so the panel around it does
	 * not close as well; every key, where the row around it reads Delete, the
	 * arrows and the letters as its own; or none, where what is around it goes
	 * by the Escape being marked as handled (`PathBar`).
	 */
	stopKeys?: 'escape' | 'all' | 'none';
}>): NameField => {
	const ref = useRef<HTMLInputElement>(null);
	const [value, setValue] = useState(initial);
	const settled = useRef(false);
	useEffect(() => {
		if (!takeFocus) return;
		ref.current?.focus();
		ref.current?.select();
	}, [takeFocus]);
	const settle = (): boolean => {
		if (settled.current) return false;
		settled.current = true;
		return true;
	};
	const onChange = (event: ChangeEvent<HTMLInputElement>) => {
		settled.current = false;
		setValue(event.target.value);
	};
	const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
		if (stopKeys === 'all') event.stopPropagation();
		if (event.key === 'Enter' && onEnter !== undefined) {
			event.preventDefault();
			onEnter();
			return;
		}
		if (event.key !== 'Escape' || event.nativeEvent.isComposing) return;
		event.preventDefault();
		if (stopKeys === 'escape') event.stopPropagation();
		onCancel();
	};
	return { element: ref, value, setValue, onChange, onKeyDown, settle };
};
