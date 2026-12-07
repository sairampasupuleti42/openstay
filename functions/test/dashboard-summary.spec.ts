import { Timestamp } from 'firebase-admin/firestore';
import type { CallableRequest } from 'firebase-functions/v2/https';
import type { Firestore } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadMyDashboardSummary } from '../src/hosting/dashboard-summary.js';
import { assertEligibleOutsideTransaction } from '../src/trust-safety/policy.js';

vi.mock('../src/trust-safety/policy.js', () => ({
  assertEligibleOutsideTransaction: vi.fn(async () => undefined),
}));

type Row = Record<string, unknown>;
type Filter = { field: string; operator: string; value: unknown };

class MemoryQuery {
  constructor(
    private readonly rows: Row[],
    private readonly filters: Filter[] = [],
  ) {}

  where(field: unknown, operator: string, value: unknown): MemoryQuery {
    return new MemoryQuery(this.rows, [...this.filters, { field: String(field), operator, value }]);
  }

  count() {
    return {
      get: async () => ({
        data: () => ({ count: this.matchingRows().length }),
      }),
    };
  }

  aggregate() {
    return {
      get: async () => ({
        data: () => {
          const rows = this.matchingRows();
          return {
            unreadCount: rows.reduce((total, row) => {
              const unreadByUid = row['unreadByUid'] as Record<string, number>;
              return total + unreadByUid['viewer'];
            }, 0),
          };
        },
      }),
    };
  }

  private matchingRows(): Row[] {
    return this.rows.filter((row) => this.filters.every(({ field, operator, value }) => {
      const actual = field.split('.').reduce<unknown>((current, segment) =>
        current && typeof current === 'object'
          ? (current as Record<string, unknown>)[segment]
          : undefined, row);
      if (operator === 'array-contains') {
        return Array.isArray(actual) && actual.includes(value);
      }
      if (operator === '==') return actual === value;
      if (actual instanceof Timestamp && value instanceof Timestamp) {
        if (operator === '>=') return actual.toMillis() >= value.toMillis();
        if (operator === '<=') return actual.toMillis() <= value.toMillis();
      }
      if (typeof actual === 'string' && typeof value === 'string') {
        if (operator === '<') return actual < value;
        if (operator === '<=') return actual <= value;
        if (operator === '>') return actual > value;
      }
      return false;
    }));
  }
}

function memoryFirestore(
  collections: Record<string, Row[]> = {},
  documents: Record<string, Row> = {},
): Firestore {
  return {
    collection: (name: string) => new MemoryQuery(collections[name] ?? []),
    doc: (path: string) => ({
      get: async () => {
        const value = documents[path];
        return {
          exists: Boolean(value),
          data: () => value,
        };
      },
    }),
  } as unknown as Firestore;
}

function dateOffset(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function pendingRequest(id: number, role: 'traveller' | 'host'): Row {
  return {
    requestId: `${role}-${id}`,
    travellerUid: role === 'traveller' ? 'viewer' : `traveller-${id}`,
    hostUid: role === 'host' ? 'viewer' : `host-${id}`,
    status: 'pending',
    startDate: dateOffset(5),
    endDate: dateOffset(7),
  };
}

function listing(id: number): Row {
  return {
    listingId: `listing-${id}`,
    hostUid: 'viewer',
    status: (['draft', 'published', 'paused', 'archived'] as const)[id % 4],
  };
}

function conversation(id: number): Row {
  return {
    conversationId: `conversation-${id}`,
    participantUids: ['viewer', `peer-${id}`],
    unreadByUid: { viewer: id % 3 },
  };
}

function callableRequest(data: unknown = {}): CallableRequest<unknown> {
  return {
    auth: { uid: 'viewer', token: { email_verified: true } },
    data,
  } as CallableRequest<unknown>;
}

const userDocuments = {
  'hostProfiles/viewer': { uid: 'viewer' },
  'users/viewer': { uid: 'viewer', accountStatus: 'active' },
};

describe('dashboard summary aggregation', () => {
  beforeEach(() => vi.clearAllMocks());

  it.each([0, 5, 20, 21, 45])(
    'counts all authorized rows at the %i-record boundary without a page cursor',
    async (recordCount) => {
      const summary = await loadMyDashboardSummary(
        callableRequest(),
        memoryFirestore({
          hostingRequests: [
            ...Array.from({ length: recordCount }, (_, index) => pendingRequest(index, 'traveller')),
            ...Array.from({ length: recordCount }, (_, index) => pendingRequest(index, 'host')),
          ],
          listings: Array.from({ length: recordCount }, (_, index) => listing(index)),
          conversations: Array.from({ length: recordCount }, (_, index) => conversation(index)),
        }, userDocuments),
      );

      expect(summary.travellerRequests).toMatchObject({
        total: recordCount,
        pendingCount: recordCount,
      });
      expect(summary.incomingRequests).toMatchObject({
        total: recordCount,
        pendingCount: recordCount,
      });
      expect(summary.listings).toMatchObject({
        total: recordCount,
        draft: Math.ceil(recordCount / 4),
        published: Math.floor((recordCount + 2) / 4),
        paused: Math.floor((recordCount + 1) / 4),
        archived: Math.floor(recordCount / 4),
      });
      expect(summary.unreadMessages).toBe(
        Array.from({ length: recordCount }, (_, index) => index % 3)
          .reduce((total, count) => total + count, 0),
      );
      expect(assertEligibleOutsideTransaction).toHaveBeenCalledWith(
        expect.anything(),
        'viewer',
        'MESSAGING',
      );
    },
  );

  it('counts request lifecycle and completion buckets across more than one page', async () => {
    const today = dateOffset(0);
    const lifecycleRequest = (
      id: string,
      status: string,
      startDate: string,
      endDate: string,
      extra: Row = {},
      role: 'traveller' | 'host' = 'traveller',
    ): Row => ({
      requestId: id,
      travellerUid: role === 'traveller' ? 'viewer' : `traveller-${id}`,
      hostUid: role === 'host' ? 'viewer' : `host-${id}`,
      status,
      startDate,
      endDate,
      ...extra,
    });
    const baseRows = [
      lifecycleRequest('pending', 'pending', dateOffset(1), dateOffset(2)),
      lifecycleRequest('active', 'accepted', dateOffset(-1), dateOffset(1)),
      lifecycleRequest('upcoming', 'accepted', dateOffset(1), dateOffset(2)),
      lifecycleRequest('legacy-unstarted', 'accepted', dateOffset(-3), dateOffset(-1)),
      lifecycleRequest('awaiting', 'accepted', dateOffset(-3), dateOffset(-1), {
        completionStatus: 'pending',
        completionReason: 'awaiting_confirmation',
      }),
      lifecycleRequest('confirmed', 'accepted', dateOffset(-3), dateOffset(-1), {
        completionStatus: 'pending',
        completionReason: 'awaiting_confirmation',
        travellerConfirmedAt: Timestamp.now(),
        hostConfirmedAt: Timestamp.now(),
      }),
      lifecycleRequest('disputed', 'accepted', dateOffset(-3), dateOffset(-1), {
        completionStatus: 'pending',
        completionReason: 'disputed',
      }),
      lifecycleRequest('completed', 'accepted', dateOffset(-3), dateOffset(-1), {
        completionStatus: 'completed',
      }),
      lifecycleRequest('checkout-today', 'accepted', dateOffset(-3), today),
      lifecycleRequest('cancelled', 'cancelled', dateOffset(1), dateOffset(2)),
      lifecycleRequest('declined', 'declined', dateOffset(1), dateOffset(2)),
    ];
    const rows = [
      ...baseRows,
      ...Array.from({ length: 15 }, (_, index) =>
        lifecycleRequest(`pending-${index}`, 'pending', dateOffset(1), dateOffset(2))),
    ];
    const hostRows = rows.map((row) => ({
      ...row,
      requestId: `host-${row['requestId']}`,
      hostUid: 'viewer',
      travellerUid: `traveller-${row['requestId']}`,
      hostConfirmedAt: row['hostConfirmedAt'] ?? undefined,
    }));
    const summary = await loadMyDashboardSummary(
      callableRequest(),
      memoryFirestore({
        hostingRequests: [...rows, ...hostRows],
        listings: [],
        conversations: [],
      }, userDocuments),
    );

    for (const result of [summary.travellerRequests, summary.incomingRequests]) {
      expect(result).toMatchObject({
        total: 26,
        pendingCount: 16,
        activeNowCount: 1,
        upcomingCount: 1,
        pastCount: 6,
        cancelledCount: 1,
        declinedCount: 1,
        actionNeededCompletionCount: 2,
        completedCount: 1,
      });
    }
  });

  it('rejects unauthenticated callers and client-selected member identifiers', async () => {
    const db = memoryFirestore({}, userDocuments);
    await expect(loadMyDashboardSummary(
      { data: {}, auth: undefined } as CallableRequest<unknown>,
      db,
    )).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(loadMyDashboardSummary(
      {
        ...callableRequest(),
        auth: { uid: 'viewer', token: { email_verified: false } },
      } as CallableRequest<unknown>,
      db,
    )).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(loadMyDashboardSummary(
      callableRequest({ uid: 'another-member' }),
      db,
    )).rejects.toMatchObject({ code: 'invalid-argument' });
  });

  it('returns a warning and null summary rather than a false zero after a count failure', async () => {
    const failingDb = {
      ...memoryFirestore({ hostingRequests: [pendingRequest(1, 'traveller')] }, userDocuments),
      collection: (name: string) => {
        const query = new MemoryQuery(
          name === 'hostingRequests' ? [pendingRequest(1, 'traveller')] : [],
        );
        return {
          ...query,
          where: (field: unknown, operator: string, value: unknown) => {
            if (String(field) === 'travellerUid' && operator === '==' && value === 'viewer') {
              return {
                where: () => ({
                  count: () => ({ get: async () => { throw new Error('query failed'); } }),
                }),
                count: () => ({ get: async () => { throw new Error('query failed'); } }),
              };
            }
            return query.where(field, operator, value);
          },
        };
      },
    } as unknown as Firestore;

    const summary = await loadMyDashboardSummary(callableRequest(), failingDb);
    expect(summary.travellerRequests).toBeNull();
    expect(summary.warnings).toContain('Could not load your travel requests.');
  });
});
