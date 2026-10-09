// crypto.randomUUID only exists in secure contexts (HTTPS / localhost) — over a LAN address
// (http://192.168.x.x:5173, which vite's `host: true` serves) it's undefined and throws, and every
// toast handler that called it died before showing anything. Use this instead, everywhere.
export function genId(): string {
  if (typeof crypto?.randomUUID === 'function') return crypto.randomUUID();
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, c => {
    const r = Math.random() * 16 | 0;
    return (c === 'x' ? r : (r & 0x3 | 0x8)).toString(16);
  });
}
