import { useEffect, useState, type FormEvent } from 'react';
import type { Account, RoleInfo } from 'shared';
import { ParchmentLayout } from '../../components/ParchmentLayout/ParchmentLayout';
import { SignedInHeader } from '../../components/SignedInHeader/SignedInHeader';
import { Button } from '../../components/Button/Button';
import api from '../../api/client';
import './Staff.css';

// Grant and revoke roles (roles.manage). Find an account by email, then add or remove roles.
// Which permissions each role grants is fixed in the database seeds.
export function Roles() {
  const [roles, setRoles] = useState<RoleInfo[] | null>(null);
  const [query, setQuery] = useState('');
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.payments.roles()
      .then(setRoles)
      .catch((e: { message?: string }) => setError(e.message ?? 'Could not load roles.'));
  }, []);

  async function search(e: FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      setAccounts(await api.payments.searchAccounts(query));
    } catch (err) {
      setError((err as { message?: string }).message ?? 'Something went wrong.');
    }
  }

  function replaceAccount(updated: Account) {
    setAccounts(list => list?.map(a => (a.id === updated.id ? updated : a)) ?? null);
  }

  return (
    <ParchmentLayout header={<SignedInHeader />} skeleton={<section className="staff--body parchment-container" />}>
      <section className="staff--body parchment-container">
        <h1 className="staff--title">Roles</h1>
        {error && <p className="staff--error" role="alert">{error}</p>}
        {roles && (
          <div className="staff--card">
            {roles.map(r => (
              <p key={r.code}>
                <strong>{r.name}</strong> <span className="staff--muted">({r.code})</span>: {r.permissions.join(', ') || 'no permissions'}
              </p>
            ))}
          </div>
        )}

        <form className="staff--card staff--search" onSubmit={search}>
          <label className="staff--field staff--grow">
            <span>Find an account by email</span>
            <input name="email" value={query} onChange={e => setQuery(e.target.value)} placeholder="name@example.com" />
          </label>
          <Button type="submit" disabled={query.trim().length < 2}>Search</Button>
        </form>

        {accounts?.length === 0 && <p className="staff--muted">No accounts match.</p>}
        {roles && accounts?.map(a => <AccountCard key={a.id} account={a} roles={roles} onChanged={replaceAccount} />)}
      </section>
    </ParchmentLayout>
  );
}

function AccountCard({ account, roles, onChanged }: { account: Account; roles: RoleInfo[]; onChanged: (a: Account) => void }) {
  const [toGrant, setToGrant] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const grantable = roles.filter(r => !account.roles.includes(r.code));

  async function change(action: 'grant' | 'revoke', roleCode: string) {
    setBusy(true);
    setError(null);
    try {
      onChanged(await api.payments.changeRole(account.id, action, roleCode));
      setToGrant('');
    } catch (e) {
      setError((e as { message?: string }).message ?? 'Something went wrong.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className="staff--card" data-testid="account">
      <span><strong>{account.email}</strong> <span className="staff--muted">{account.name}</span></span>
      <div className="staff--row staff--chips">
        {account.roles.length === 0 && <span className="staff--muted">No roles (ordinary customer)</span>}
        {account.roles.map(code => (
          <span key={code} className="staff--chip">
            {roles.find(r => r.code === code)?.name ?? code}
            <Button variant="ghost" color="danger" size="sm" onClick={() => change('revoke', code)} disabled={busy} aria-label={`Remove ${code}`}>Remove</Button>
          </span>
        ))}
      </div>
      {grantable.length > 0 && (
        <div className="staff--search">
          <label className="staff--field staff--grow">
            <span>Add a role</span>
            <select name="role" value={toGrant} onChange={e => setToGrant(e.target.value)}>
              <option value="" disabled>Choose a role</option>
              {grantable.map(r => <option key={r.code} value={r.code}>{r.name}</option>)}
            </select>
          </label>
          <Button onClick={() => change('grant', toGrant)} disabled={!toGrant || busy}>Grant</Button>
        </div>
      )}
      {error && <p className="staff--error" role="alert">{error}</p>}
    </article>
  );
}
