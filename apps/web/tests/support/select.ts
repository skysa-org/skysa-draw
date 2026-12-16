import { screen } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';

/**
 * Chooses `option` in the select named `name` (`components/ui/Select.tsx`)
 * as a user does: opening its list with a click and pressing the option.
 */
export const chooseOption = async (user: UserEvent, name: string, option: string) => {
	await user.click(screen.getByRole('combobox', { name }));
	await user.click(screen.getByRole('option', { name: option }));
};
