import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import api from '../../api/client';
import { ForgotPassword } from './ForgotPassword';

const SENT = 'If that email is registered, a reset link is on its way. Check your inbox.';

function renderPage() {
  return render(<MemoryRouter><ForgotPassword /></MemoryRouter>);
}

describe('Forgot password', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sends the typed email and shows the same message either way', async () => {
    const forgot = vi.spyOn(api.auth, 'forgotPassword').mockResolvedValue(undefined);
    renderPage();
    await userEvent.type(screen.getByLabelText('Email'), 'ava@test.local');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText(SENT)).toBeInTheDocument();
    expect(forgot).toHaveBeenCalledWith({ email: 'ava@test.local' });
  });

  it('asks for an email before sending anything', async () => {
    const forgot = vi.spyOn(api.auth, 'forgotPassword').mockResolvedValue(undefined);
    renderPage();
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Enter your email')).toBeInTheDocument();
    expect(forgot).not.toHaveBeenCalled();
  });

  it('says so when the request itself fails', async () => {
    vi.spyOn(api.auth, 'forgotPassword').mockRejectedValue(new Error('network'));
    renderPage();
    await userEvent.type(screen.getByLabelText('Email'), 'ava@test.local');
    await userEvent.click(screen.getByRole('button', { name: 'Send reset link' }));
    expect(await screen.findByText('Could not send the reset link. Try again.')).toBeInTheDocument();
    expect(screen.queryByText(SENT)).not.toBeInTheDocument();
  });

  it('links back to log in', () => {
    renderPage();
    expect(screen.getByRole('link', { name: 'Back to log in' })).toHaveAttribute('href', '/login');
  });
});
