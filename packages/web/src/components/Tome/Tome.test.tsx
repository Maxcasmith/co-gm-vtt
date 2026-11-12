import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { writeUserSession, clearUserSession } from '../../api/userSession';
import { Tome } from './Tome';

const signedInWith = (permissions: string[]) =>
  writeUserSession({ firstName: 'Ada', lastName: 'Admin', email: 'ada@example.com', products: [], permissions });
const renderAt = (path: string) => render(<MemoryRouter initialEntries={[path]}><Tome title="Page">content</Tome></MemoryRouter>);
const tabs = () => within(screen.getByRole('navigation', { name: 'Account' }));

describe('Tome', () => {
  afterEach(clearUserSession);

  it('customers get the four account tabs, no Staff, and the open one is marked', () => {
    signedInWith([]);
    renderAt('/profile/billing');
    expect(tabs().getAllByRole('link').map(l => l.textContent)).toEqual(['Profile', 'My Games', 'Settings', 'Billing']);
    expect(tabs().getByRole('link', { name: 'Billing' })).toHaveAttribute('aria-current', 'page');
    expect(tabs().getByRole('link', { name: 'Profile' })).not.toHaveAttribute('aria-current');
  });

  it('staff get a Staff tab leading to the first page they may see, and only those pages', () => {
    signedInWith(['payments.logs.view', 'discounts.manage']);
    renderAt('/profile/staff/payments');
    expect(tabs().getByRole('link', { name: 'Staff' })).toHaveAttribute('href', '/profile/staff/payments');
    expect(tabs().getByRole('link', { name: 'Staff' })).toHaveAttribute('aria-current', 'page');
    const staff = within(screen.getByRole('navigation', { name: 'Staff pages' }));
    expect(staff.getAllByRole('link').map(l => l.textContent)).toEqual(['Payment logs', 'Promo codes']);
  });

  it('the page has one real heading (the loading copy has none)', () => {
    signedInWith([]);
    renderAt('/profile');
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
  });
});
