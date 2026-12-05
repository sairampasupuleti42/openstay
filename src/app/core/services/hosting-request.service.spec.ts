import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { Auth } from '@angular/fire/auth';
import { Firestore } from '@angular/fire/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { HostingRequestService } from './hosting-request.service';
import { BrowserCacheService } from '../cache/browser-cache.service';
import { stayRequestCacheKey } from '../cache/browser-cache-logic';

const mocks = vi.hoisted(() => ({ getFunctions: vi.fn(), httpsCallable: vi.fn(), connectFunctionsEmulator: vi.fn() }));
vi.mock('firebase/functions', async (original) => ({
  ...await original<typeof import('firebase/functions')>(),
  ...mocks,
}));

describe('HostingRequestService', () => {
  beforeEach(() => {
    mocks.getFunctions.mockReset();
    mocks.httpsCallable.mockReset();
  });

  it('uses the participant-specific callables and forwards their results and errors', async () => {
    const call = vi.fn().mockResolvedValue({ data: { items: [], nextCursor: null } });
    mocks.getFunctions.mockReturnValue({});
    mocks.httpsCallable.mockReturnValue(call);
    TestBed.configureTestingModule({ providers: [
      HostingRequestService, { provide: FirebaseApp, useValue: {} }, { provide: Firestore, useValue: {} },
    ] });
    const service = TestBed.inject(HostingRequestService);
    expect(await service.list('mine', null)).toEqual({ items: [], nextCursor: null });
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'listTravellerHostingRequests');
    await service.list('incoming', 'cursor');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'listHostHostingRequests');
    expect(call).toHaveBeenLastCalledWith({ cursor: 'cursor' });
    await service.decide('id', 'accept');
    expect(mocks.httpsCallable).toHaveBeenLastCalledWith(expect.anything(), 'decideHostingRequest');
    expect(call).toHaveBeenLastCalledWith({ requestId: 'id', action: 'accept' });
    call.mockRejectedValueOnce(new Error('Unavailable'));
    await expect(service.details('id')).rejects.toThrow('Unavailable');
  });

  it('caches stay request details per authenticated UID and clears on state changes', async () => {
    const authMock: { currentUser: { uid: string } | null } = { currentUser: { uid: 'traveller-1' } };
    const call = vi.fn()
      .mockResolvedValueOnce({ data: { requestId: 'req-1', status: 'pending' } })
      .mockResolvedValueOnce({ data: { requestId: 'req-1', status: 'accepted' } })
      .mockResolvedValueOnce({ data: { status: 'accepted' } })
      .mockResolvedValueOnce({ data: { requestId: 'req-1', status: 'completed' } });
    mocks.getFunctions.mockReturnValue({});
    mocks.httpsCallable.mockReturnValue(call);

    TestBed.configureTestingModule({
      providers: [
        HostingRequestService,
        BrowserCacheService,
        { provide: FirebaseApp, useValue: {} },
        { provide: Firestore, useValue: {} },
        { provide: Auth, useValue: authMock },
      ],
    });
    const cache = TestBed.inject(BrowserCacheService);
    cache.clear();
    const service = TestBed.inject(HostingRequestService);

    const first = await service.details('req-1');
    expect(first).toEqual({ requestId: 'req-1', status: 'pending' });
    expect(cache.get(stayRequestCacheKey('req-1', 'traveller-1'))).toEqual({ requestId: 'req-1', status: 'pending' });
    expect(cache.get(stayRequestCacheKey('req-1'))).toBeNull();

    // Cached hit for same UID
    const cachedHit = await service.details('req-1');
    expect(cachedHit).toEqual({ requestId: 'req-1', status: 'pending' });
    expect(call).toHaveBeenCalledTimes(1);

    // Different UID must not read traveller-1's cache
    authMock.currentUser = { uid: 'host-2' };
    const otherUserRead = await service.details('req-1');
    expect(otherUserRead).toEqual({ requestId: 'req-1', status: 'accepted' });
    expect(call).toHaveBeenCalledTimes(2);

    // Mutation clears UID-scoped cache
    await service.decide('req-1', 'accept');
    expect(cache.get(stayRequestCacheKey('req-1', 'host-2'))).toBeNull();

    // Unauthenticated call does not write to cache
    authMock.currentUser = null;
    const unauthRead = await service.details('req-1');
    expect(unauthRead).toEqual({ requestId: 'req-1', status: 'completed' });
    expect(cache.get(stayRequestCacheKey('req-1'))).toBeNull();
  });
});

