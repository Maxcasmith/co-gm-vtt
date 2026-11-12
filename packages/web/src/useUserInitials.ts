import { useEffect, useState } from 'react';
import api from './api/client';
import { isSignedIn, readUserSession } from './api/userSession';

const PLACEHOLDER_INITIALS = 'U';

function initialsFor(user: { firstName: string; lastName: string }): string {
  return `${user.firstName[0] ?? ''}${user.lastName[0] ?? ''}`.toUpperCase() || PLACEHOLDER_INITIALS;
}

// null = logged out. Non-null = logged in. The login cookie is only exchanged
// for user info once per browser session — cached in sessionStorage by AuthService.me() —
// so every header reads that cache instead of re-fetching /users/me on every mount.
export function useUserInitials(): string | null {
  const [initials, setInitials] = useState<string | null>(() => {
    if (!isSignedIn()) return null;
    const cached = readUserSession();
    return cached ? initialsFor(cached) : PLACEHOLDER_INITIALS;
  });

  useEffect(() => {
    if (!isSignedIn() || readUserSession()) return;
    api.auth.me()
      .then(user => setInitials(initialsFor(user)))
      .catch(() => {});
  }, []);

  return initials;
}
