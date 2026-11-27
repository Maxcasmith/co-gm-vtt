import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import api from '../../api/client';
import { clearUserSession, writeUserSession } from '../../api/userSession';
import { Settings } from './Settings';

const USER = { id: 'u1', firstName: 'Ava', lastName: 'Test', email: 'ava@test.local', products: [], permissions: [] };

function renderPage() {
  return render(<MemoryRouter><Settings /></MemoryRouter>);
}

describe('Settings password', () => {
  beforeEach(() => {
    vi.spyOn(api.auth, 'sessions').mockResolvedValue([]);
    writeUserSession(USER);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    clearUserSession();
  });

  it('has no in-app change-password form any more', () => {
    renderPage();
    expect(screen.queryByLabelText('Current Password')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Update Password' })).not.toBeInTheDocument();
  });

  it('sends a reset email to the signed-in account', async () => {
    const forgot = vi.spyOn(api.auth, 'forgotPassword').mockResolvedValue(undefined);
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }));
    expect(forgot).toHaveBeenCalledWith({ email: USER.email });
    expect(await screen.findByText(`Reset link sent to ${USER.email}.`)).toBeInTheDocument();
  });

  it('looks the account up when it is not cached yet', async () => {
    clearUserSession();
    vi.spyOn(api.auth, 'me').mockResolvedValue(USER);
    const forgot = vi.spyOn(api.auth, 'forgotPassword').mockResolvedValue(undefined);
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }));
    expect(forgot).toHaveBeenCalledWith({ email: USER.email });
  });

  it('says so when sending fails', async () => {
    vi.spyOn(api.auth, 'forgotPassword').mockRejectedValue(new Error('network'));
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Email me a reset link' }));
    expect(await screen.findByText('Could not send the reset link. Try again.')).toBeInTheDocument();
  });
});
