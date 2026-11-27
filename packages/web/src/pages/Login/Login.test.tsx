import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { GoogleOAuthProvider } from '@react-oauth/google';
import { Login } from './Login';

describe('Login', () => {
  it('links to forgot password', () => {
    render(<GoogleOAuthProvider clientId="test"><MemoryRouter><Login /></MemoryRouter></GoogleOAuthProvider>);
    expect(screen.getByRole('link', { name: 'Forgot password?' })).toHaveAttribute('href', '/forgot-password');
  });
});
