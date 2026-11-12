import { useState, type ReactNode } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { ParchmentLayout } from '../ParchmentLayout/ParchmentLayout';
import { SignedInHeader } from '../SignedInHeader/SignedInHeader';
import { readUserSession } from '../../api/userSession';
import './Tome.css';

// The signed-in account pages, as one leather-bound journal: a page per section and index tabs on
// its fore-edge. Staff pages share one "Staff" tab with their own row of links on the page. Tabs and
// links show only what the account's permissions allow — the payments service re-checks every action.
const STAFF_PAGES = [
  { to: '/profile/staff/refunds', label: 'Refund requests', permission: 'payments.refunds.view' },
  { to: '/profile/staff/payments', label: 'Payment logs', permission: 'payments.logs.view' },
  { to: '/profile/staff/roles', label: 'Roles', permission: 'roles.manage' },
  { to: '/profile/staff/products', label: 'Prices', permission: 'products.manage' },
  { to: '/profile/staff/discounts', label: 'Promo codes', permission: 'discounts.manage' },
];

interface TomeProps {
  title: string;
  /** One line under the title, in italics. */
  subtitle?: ReactNode;
  /**
   * Which tabs to show. Defaults to the cached /users/me copy, read when the page mounts. A page that
   * re-fetches /users/me (Profile) passes the fresh list: the cache is read outside React, so the
   * React Compiler won't re-render the tabs when it changes.
   */
  permissions?: string[];
  children: ReactNode;
}

export function Tome({ title, subtitle, permissions, children }: TomeProps) {
  const [cached] = useState(() => readUserSession()?.permissions ?? []);
  const allowed = permissions ?? cached;
  return (
    <ParchmentLayout header={<SignedInHeader />} skeleton={<TomeFrame title={title} subtitle={subtitle} permissions={allowed} placeholder />}>
      <TomeFrame title={title} subtitle={subtitle} permissions={allowed}>{children}</TomeFrame>
    </ParchmentLayout>
  );
}

/** `placeholder`: the loading copy shown over the page — same shape, but no links or headings of its own. */
function TomeFrame({ title, subtitle, permissions, children, placeholder = false }: Omit<TomeProps, 'children' | 'permissions'> & {
  permissions: string[];
  children?: ReactNode;
  placeholder?: boolean;
}) {
  const { pathname } = useLocation();
  const staffPages = STAFF_PAGES.filter(p => permissions.includes(p.permission));
  const inStaff = pathname.startsWith('/profile/staff');

  const tabs = [
    { to: '/profile', label: 'Profile', end: true },
    { to: '/profile/my-games', label: 'My Games' },
    { to: '/profile/settings', label: 'Settings' },
    { to: '/profile/billing', label: 'Billing' },
  ];

  if (placeholder) {
    return (
      <div className="tome" aria-hidden="true">
        <div className="tome--cover">
          <div className="tome--page"><div className="tome--head"><div className="tome--title">{title}</div></div></div>
          <div className="tome--tabs">{tabs.map(t => <span key={t.to} className="tome--tab">{t.label}</span>)}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="tome">
      <div className="tome--cover">
        <article className="tome--page">
          <header className="tome--head">
            <h1 className="tome--title">{title}</h1>
            {subtitle && <p className="tome--subtitle">{subtitle}</p>}
          </header>
          {inStaff && staffPages.length > 1 && (
            <nav className="tome--staff-nav" aria-label="Staff pages">
              {staffPages.map(p => <NavLink key={p.to} to={p.to} className="tome--staff-link">{p.label}</NavLink>)}
            </nav>
          )}
          {children}
        </article>
        <nav className="tome--tabs" aria-label="Account">
          {tabs.map(t => (
            <NavLink key={t.to} to={t.to} end={t.end} className="tome--tab">{t.label}</NavLink>
          ))}
          {staffPages.length > 0 && (
            <NavLink to={staffPages[0]!.to} className={`tome--tab${inStaff ? ' active' : ''}`} aria-current={inStaff ? 'page' : undefined}>
              Staff
            </NavLink>
          )}
        </nav>
      </div>
    </div>
  );
}

export type SealTone = 'good' | 'waiting' | 'warning' | 'over';

/** A wax seal stamped beside a status, its colour carrying the meaning; the label says it in words. */
export function Seal({ tone, label }: { tone: SealTone; label: string }) {
  return (
    <span className="seal-status">
      <span className={`seal seal--${tone}`} aria-hidden="true" />
      <span className="seal-status--label">{label}</span>
    </span>
  );
}

/** Label ········ value, as a ledger writes it. */
export function LedgerRow({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="ledger--row">
      <dt className="ledger--label">{label}</dt>
      <span className="ledger--leader" aria-hidden="true" />
      <dd className="ledger--value">{children}</dd>
    </div>
  );
}
