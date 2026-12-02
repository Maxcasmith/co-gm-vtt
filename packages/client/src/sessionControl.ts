import { useEffect, useState } from 'react';
import { useAppMeta, type Platform } from './AppMetaContext.tsx';

// Start and End Session belong to the game's owner (api gameOwner.ts): on the web, the account that created the game,
// proven by the login cookie the web site set; on desktop, a browser on the host machine.

const API = `http://${window.location.hostname}:3001`;

/** The login cookie only rides along on the web — desktop's api answers with open, cookie-less CORS. */
export const credentialsFor = (platform: Platform): RequestCredentials => platform === 'web' ? 'include' : 'same-origin';

/** A request that carries the login, refreshing it once when the 15-minute access token has lapsed. */
export async function withLogin(url: string, init: RequestInit, platform: Platform): Promise<Response> {
  const send = () => fetch(url, { ...init, credentials: credentialsFor(platform) });
  const res = await send();
  if (res.status !== 401 || platform !== 'web') return res;
  const refreshed = await fetch(`${API}/api/auth/refresh`, { method: 'POST', credentials: 'include' }).catch(() => null);
  return refreshed?.ok ? send() : res;
}

/** Whether this browser may start and end the game's sessions. False until the api says otherwise. */
export function useSessionOwner(campaignId: string): boolean {
  const { platform } = useAppMeta();
  const [owner, setOwner] = useState(false);
  useEffect(() => {
    let live = true;
    withLogin(`${API}/api/campaigns/${encodeURIComponent(campaignId)}/session/control`, {}, platform)
      .then(r => r.ok ? r.json() as Promise<{ owner: boolean }> : { owner: false })
      .then(r => { if (live) setOwner(r.owner); })
      .catch(() => {});
    return () => { live = false; };
  }, [campaignId, platform]);
  return owner;
}

export function setSessionRunning(campaignId: string, running: boolean, platform: Platform): Promise<Response> {
  return withLogin(`${API}/api/campaigns/${encodeURIComponent(campaignId)}/session/${running ? 'start' : 'end'}`, { method: 'POST' }, platform);
}
