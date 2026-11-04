import { gamePasswordFor } from '../login.ts';

const API = `http://${window.location.hostname}:3001`;

/** Uploads a cropped portrait (base64 JPEG) for a character being created; the server makes its token too.
 * Used by the Profile step and by loading a character file (its portrait re-uploaded under the new id). */
export async function uploadPortrait(campaignId: string, charId: string, base64image: string): Promise<{ portraitPath: string; tokenPath: string }> {
  const r = await fetch(`${API}/api/campaigns/${campaignId}/party/portrait`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ gamePassword: gamePasswordFor(campaignId), charId, base64image }),
  });
  const data = await r.json() as { portraitPath?: string; tokenPath?: string; error?: string };
  if (data.error) throw new Error(data.error);
  return { portraitPath: data.portraitPath ?? '', tokenPath: data.tokenPath ?? '' };
}
