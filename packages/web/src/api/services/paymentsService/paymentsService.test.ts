import { PaymentsService } from './paymentsService';
import type { AuthService } from '../authService/authService';

// Tests pass a stand-in AuthService with only refreshToken (the one method PaymentsService uses), hence the casts.
const json = (status: number, body: object) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('PaymentsService', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the login cookie to the payments service', async () => {
    const fetchMock = vi.fn().mockResolvedValue(json(200, { canManageSubscription: false, credits: { allowance: 0, purchased: 0, total: 0 }, subscription: null, payments: [] }));
    vi.stubGlobal('fetch', fetchMock);
    await new PaymentsService({ refreshToken: vi.fn() } as unknown as AuthService).billing();
    expect(fetchMock.mock.calls[0]![0]).toMatch(/\/api\/billing$/);
    expect(fetchMock.mock.calls[0]![1].credentials).toBe('include');
  });

  it('an expired login is refreshed once, then the request is retried', async () => {
    const fetchMock = vi.fn()
      .mockResolvedValueOnce(json(401, { code: 'TOKEN_EXPIRED', error: 'Session expired' }))
      .mockResolvedValueOnce(json(200, { canManageSubscription: false, credits: { allowance: 0, purchased: 0, total: 0 }, subscription: null, payments: [] }));
    vi.stubGlobal('fetch', fetchMock);
    const refreshToken = vi.fn().mockResolvedValue({ expires_in: 900 });
    const result = await new PaymentsService({ refreshToken } as unknown as AuthService).billing();
    expect(refreshToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.payments).toEqual([]);
  });

  it('a refused request throws the server message, without refreshing', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(json(403, { code: 'FORBIDDEN', error: "You don't have permission to do that." })));
    const refreshToken = vi.fn();
    await expect(new PaymentsService({ refreshToken } as unknown as AuthService).paymentLogs())
      .rejects.toMatchObject({ status: 403, message: "You don't have permission to do that." });
    expect(refreshToken).not.toHaveBeenCalled();
  });

  it('a reply that is not JSON is an error, never data', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('<html>', { status: 200 })));
    await expect(new PaymentsService({ refreshToken: vi.fn() } as unknown as AuthService).billing()).rejects.toMatchObject({ status: 200 });
  });
});
