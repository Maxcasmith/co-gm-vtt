import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import api from '../../api/client';
import { ResetPassword } from './ResetPassword';

function renderPage(url = '/reset-password?token=abc123') {
  return render(
    <MemoryRouter initialEntries={[url]}>
      <Routes>
        <Route path="/reset-password" element={<ResetPassword />} />
        <Route path="/login" element={<p>Login page</p>} />
      </Routes>
    </MemoryRouter>,
  );
}

async function fill(password: string, confirm: string) {
  await userEvent.type(screen.getByLabelText('New password'), password);
  await userEvent.type(screen.getByLabelText('Confirm password'), confirm);
  await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
}

describe('Reset password', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the token from the link with the new password', async () => {
    const reset = vi.spyOn(api.auth, 'resetPassword').mockResolvedValue(undefined);
    renderPage();
    await fill('new password here', 'new password here');
    expect(reset).toHaveBeenCalledWith({ token: 'abc123', newPassword: 'new password here' });
  });

  it('shows success and a way to log in', async () => {
    vi.spyOn(api.auth, 'resetPassword').mockResolvedValue(undefined);
    renderPage();
    await fill('new password here', 'new password here');
    expect(await screen.findByText('Password reset. You can log in with it now.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
    expect(await screen.findByText('Login page')).toBeInTheDocument();
  });

  it('refuses mismatched passwords without calling the api', async () => {
    const reset = vi.spyOn(api.auth, 'resetPassword').mockResolvedValue(undefined);
    renderPage();
    await fill('new password here', 'different password');
    expect(await screen.findByText('Passwords do not match')).toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();
  });

  it('refuses a password under 8 characters without calling the api', async () => {
    const reset = vi.spyOn(api.auth, 'resetPassword').mockResolvedValue(undefined);
    renderPage();
    await fill('short', 'short');
    expect(await screen.findByText('Password must be at least 8 characters')).toBeInTheDocument();
    expect(reset).not.toHaveBeenCalled();
  });

  it('says the link is bad when the api refuses the token', async () => {
    vi.spyOn(api.auth, 'resetPassword').mockRejectedValue({ code: 'INVALID_RESET_TOKEN', message: 'request failed', status: 400 });
    renderPage();
    await fill('new password here', 'new password here');
    expect(await screen.findByText('This reset link is invalid or has expired.')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Request a new link' })).toHaveAttribute('href', '/forgot-password');
  });

  it('says so on any other failure', async () => {
    vi.spyOn(api.auth, 'resetPassword').mockRejectedValue(new Error('network'));
    renderPage();
    await fill('new password here', 'new password here');
    expect(await screen.findByText('Could not reset the password. Try again.')).toBeInTheDocument();
  });

  it('shows no form when the link has no token', () => {
    renderPage('/reset-password');
    expect(screen.getByText('This reset link is invalid or has expired.')).toBeInTheDocument();
    expect(screen.queryByLabelText('New password')).not.toBeInTheDocument();
  });
});
