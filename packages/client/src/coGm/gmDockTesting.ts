import { screen, waitFor } from '@testing-library/react';
import type userEvent from '@testing-library/user-event';

/** Test helpers for the GM seat's windows (GmDock). */

/** A window's tab clicked, then waited on: dockview draws its body a moment later. */
export async function openTab(user: Pick<ReturnType<typeof userEvent.setup>, 'click'>, name: string) {
  const tab = screen.getByRole('tab', { name });
  await user.click(tab);
  await waitFor(() => {
    if (!document.querySelector(`[data-window="${tab.getAttribute('data-tab-panel-id')}"] > .gm-window-body`)?.childElementCount) throw new Error(`${name} isn't drawn yet`);
  });
}

// dockview's own: each stack is a region named for its front window, and it has status and alert regions to announce
// layout changes. The page's own are the rest.
const mine = (els: HTMLElement[]) => els.filter(e => !e.matches('.dv-groupview, .dv-live-region, .dv-live-region-assertive'));
export const region = (name: string) => mine(screen.queryAllByRole('region', { name }))[0] ?? null;
export const statuses = () => mine(screen.queryAllByRole('status'));
export const alerts = () => mine(screen.queryAllByRole('alert'));
