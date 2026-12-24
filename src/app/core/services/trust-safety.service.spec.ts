import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { Auth } from '@angular/fire/auth';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../auth/auth.service';
import { TrustSafetyService } from './trust-safety.service';

const mocks = vi.hoisted(() => ({
  connectFunctionsEmulator: vi.fn(),
  getFunctions: vi.fn(),
  httpsCallable: vi.fn(),
}));

vi.mock('firebase/functions', async (original) => ({
  ...await original<typeof import('firebase/functions')>(),
  ...mocks,
}));

describe('TrustSafetyService', () => {
  beforeEach(() => {
    mocks.connectFunctionsEmulator.mockReset();
    mocks.getFunctions.mockReset().mockReturnValue({});
    mocks.httpsCallable.mockReset();
  });

  function createService() {
    const firebaseAuth: { currentUser: { uid: string } | null } = {
      currentUser: { uid: 'member-1' },
    };
    const auth = { requireCurrentUser: vi.fn().mockResolvedValue({ uid: 'member-1' }) };

    TestBed.configureTestingModule({
      providers: [
        TrustSafetyService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Auth, useValue: firebaseAuth },
        { provide: AuthService, useValue: auth },
      ],
    });

    return { service: TestBed.inject(TrustSafetyService), auth, firebaseAuth };
  }

  it('forwards authenticated callable requests and returns their result', async () => {
    const call = vi.fn().mockResolvedValue({ data: { items: [], nextCursor: null } });
    mocks.httpsCallable.mockReturnValue(call);
    const { service } = createService();

    await expect(service.listCases('cursor', 'open')).resolves.toEqual({
      items: [],
      nextCursor: null,
    });

    expect(mocks.getFunctions).toHaveBeenCalledOnce();
    expect(mocks.httpsCallable).toHaveBeenCalledWith(
      expect.anything(),
      'listModerationCases',
    );
    expect(call).toHaveBeenCalledWith({ cursor: 'cursor', status: 'open' });
  });

  it('does not call the backend if the signed-in account changes before the request', async () => {
    mocks.httpsCallable.mockReturnValue(vi.fn());
    const { service, firebaseAuth } = createService();
    firebaseAuth.currentUser = { uid: 'member-2' };

    await expect(service.getDiscoveryConsent()).rejects.toThrow('AUTH_ACCOUNT_CHANGED');
    expect(mocks.httpsCallable).not.toHaveBeenCalled();
  });

  it('rejects a response if the signed-in account changes while the request is in flight', async () => {
    const { service, firebaseAuth } = createService();
    mocks.httpsCallable.mockReturnValue(
      vi.fn(async () => {
        firebaseAuth.currentUser = { uid: 'member-2' };
        return { data: { enabled: true, visibility: {} } };
      }),
    );

    await expect(service.getDiscoveryConsent()).rejects.toThrow('AUTH_ACCOUNT_CHANGED');
  });
});
