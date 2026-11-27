import { useEffect, useState } from 'react';
import { Button } from '../../components/Button/Button';
import { Tome } from '../../components/Tome/Tome';
import api from '../../api/client';
import { readUserSession } from '../../api/userSession';
import './Settings.css';

// No in-app password change: a new password always goes through the emailed reset link.
function PasswordSection() {
  const [error, setError] = useState('');
  const [sentTo, setSentTo] = useState('');
  const [sending, setSending] = useState(false);

  async function sendResetLink() {
    setError('');
    setSending(true);
    try {
      const { email } = readUserSession() ?? await api.auth.me();
      await api.auth.forgotPassword({ email });
      setSentTo(email);
    } catch (err) {
      console.error('Reset link failed:', err);
      setError('Could not send the reset link. Try again.');
    } finally {
      setSending(false);
    }
  }

  return (
    <section className="tome--section">
      <h2 className="tome--heading">Password</h2>
      <p className="tome--text">We will email you a link to choose a new password.</p>
      <div className="settings--password-form">
        {error && <p className="settings--password-error">{error}</p>}
        {sentTo && <p className="settings--password-success">Reset link sent to {sentTo}.</p>}
        <Button disabled={sending} onClick={sendResetLink}>Email me a reset link</Button>
      </div>
    </section>
  );
}

interface Session {
  id: string;
  createdAt: string;
  expiresAt: string;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

function SessionsSection() {
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  useEffect(() => {
    api.auth.sessions().then(setSessions).catch(() => setSessions([]));
  }, []);

  async function revoke(id: string) {
    setRevokingId(id);
    try {
      await api.auth.revokeSession(id);
      setSessions(prev => (prev ?? []).filter(s => s.id !== id));
    } catch (err) {
      console.error('Revoke session failed:', err);
    } finally {
      setRevokingId(null);
    }
  }

  return (
    <section className="tome--section">
      <h2 className="tome--heading">Signed-in devices</h2>
      <p className="tome--text">Every place this account is signed in. Sign one out if you don't recognise it.</p>
      {sessions === null && <p className="settings--sessions-empty">Loading…</p>}
      {sessions !== null && sessions.length === 0 && <p className="settings--sessions-empty">No open sessions.</p>}
      {sessions !== null && sessions.length > 0 && (
        <ul className="settings--sessions-list">
          {sessions.map(s => (
            <li className="settings--session-row" key={s.id}>
              <div>
                <p className="settings--session-started">Started {formatDate(s.createdAt)}</p>
                <p className="settings--session-expires">Expires {formatDate(s.expiresAt)}</p>
              </div>
              <Button
                variant="outline"
                color="danger"
                disabled={revokingId === s.id}
                onClick={() => revoke(s.id)}
              >
                Sign out
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

export function Settings() {
  return (
    <Tome title="Settings">
      <PasswordSection />
      <SessionsSection />
    </Tome>
  );
}
