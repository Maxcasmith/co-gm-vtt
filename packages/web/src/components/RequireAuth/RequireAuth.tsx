import { useEffect, useState, type ReactNode } from 'react';
import { Navigate } from 'react-router-dom';
import api from '../../api/client';
import { isSignedIn, readUserSession } from '../../api/userSession';

interface RequireAuthProps {
  children: ReactNode;
}

// Optimistic like the rest of the app's auth UI: renders immediately if the signed-in cookie exists and
// /users/me is already cached this session; bounces to /login only if that check actually fails.
// With no cached copy yet (first page after logging in) it waits for /users/me before rendering, so the
// page reads the account's real permissions on mount (tabs, staff buttons) instead of an empty cache.
export function RequireAuth({ children }: RequireAuthProps) {
  const hasToken = isSignedIn();
  const [invalid, setInvalid] = useState(false);
  const [known, setKnown] = useState(() => readUserSession() !== null);

  useEffect(() => {
    if (!hasToken || known) return;
    api.auth.me().then(() => setKnown(true), () => setInvalid(true));
  }, [hasToken, known]);

  if (!hasToken || invalid) return <Navigate to="/login" replace />;
  if (!known) return null;
  return <>{children}</>;
}
