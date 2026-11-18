import { PAYMENTS_URL } from '../data/products';
import { consumeReturnTo, goAfterAuth, rememberReturnTo, safeReturnTo, withReturnTo } from './returnTo';

const purchase = `${PAYMENTS_URL}/purchase?product=desktop`;

describe('returnTo', () => {
  beforeEach(() => sessionStorage.clear());

  it('only allows our own paths and the payments site', () => {
    expect(safeReturnTo('/profile/billing')).toBe('/profile/billing');
    expect(safeReturnTo(purchase)).toBe(purchase);
    expect(safeReturnTo(`${window.location.origin}/products`)).toBe(`${window.location.origin}/products`);
    expect(safeReturnTo('https://evil.example.com/purchase')).toBeNull();
    expect(safeReturnTo('//evil.example.com')).toBeNull();
    expect(safeReturnTo('javascript:alert(1)')).toBeNull();
    expect(safeReturnTo(null)).toBeNull();
  });

  it('remembers ?returnTo= and hands it on to /signup', () => {
    rememberReturnTo(new URLSearchParams({ returnTo: purchase }));
    expect(withReturnTo('/signup')).toBe(`/signup?returnTo=${encodeURIComponent(purchase)}`);
  });

  it('forgets a leftover target when login is opened without one', () => {
    rememberReturnTo(new URLSearchParams({ returnTo: purchase }));
    rememberReturnTo(new URLSearchParams());
    expect(consumeReturnTo()).toBeNull();
    expect(withReturnTo('/signup')).toBe('/signup');
  });

  it('ignores an unsafe ?returnTo=', () => {
    rememberReturnTo(new URLSearchParams({ returnTo: 'https://evil.example.com' }));
    expect(consumeReturnTo()).toBeNull();
  });

  it('after auth: navigates in-app for a path, and only once', () => {
    const navigate = vi.fn();
    rememberReturnTo(new URLSearchParams({ returnTo: '/profile/billing' }));
    goAfterAuth(navigate, '/profile');
    expect(navigate).toHaveBeenCalledWith('/profile/billing');
    goAfterAuth(navigate, '/profile');
    expect(navigate).toHaveBeenLastCalledWith('/profile');
  });

  it('after auth: leaves for the payments site with a full page load', () => {
    const assign = vi.fn();
    vi.stubGlobal('location', { ...window.location, origin: window.location.origin, assign });
    rememberReturnTo(new URLSearchParams({ returnTo: purchase }));
    const navigate = vi.fn();
    goAfterAuth(navigate, '/profile');
    expect(assign).toHaveBeenCalledWith(purchase);
    expect(navigate).not.toHaveBeenCalled();
    vi.unstubAllGlobals();
  });
});
