import assert from 'node:assert/strict';
import test from 'node:test';
import {
  areValidLanguageCodes,
  canConfirmStayCompletion,
  canInitiateStayCompletion,
  classifyAcceptedStayTiming,
  createAsyncGenerationTracker,
  evaluateHostProfileState,
  getAllowedHostListingActions,
  groupHostingRequests,
  isAcceptedStayActiveNow,
  isCheckoutDayAwaitingPostCheckout,
  parseLanguageCodes,
  summarizeHostListings,
  summarizeRequests,
  WorkflowRequestLike,
} from './host-traveler-workflow-logic';

function makeRequest(overrides: Partial<WorkflowRequestLike> = {}): WorkflowRequestLike {
  return {
    requestId: 'req-1',
    listingId: 'listing-1',
    startDate: '2030-03-01',
    endDate: '2030-03-05',
    status: 'pending',
    completion: { status: 'not_started', reason: null, viewerConfirmed: false },
    ...overrides,
  };
}

test('classifyAcceptedStayTiming distinguishes active, upcoming, checkout day, and past', () => {
  const today = '2026-06-15';
  assert.equal(classifyAcceptedStayTiming('2026-06-10', '2026-06-18', today), 'active');
  assert.equal(classifyAcceptedStayTiming('2026-06-15', '2026-06-18', today), 'active');
  assert.equal(classifyAcceptedStayTiming('2026-06-20', '2026-06-22', today), 'upcoming');
  assert.equal(classifyAcceptedStayTiming('2026-06-10', '2026-06-15', today), 'checkout_today');
  assert.equal(classifyAcceptedStayTiming('2026-06-10', '2026-06-14', today), 'past');

  assert.equal(
    isAcceptedStayActiveNow({ status: 'accepted', startDate: '2026-06-14', endDate: '2026-06-16' }, today),
    true,
  );
  assert.equal(
    isAcceptedStayActiveNow({ status: 'pending', startDate: '2026-06-14', endDate: '2026-06-16' }, today),
    false,
  );
});

test('completion initiation opens strictly after checkout date passes', () => {
  const today = '2026-06-15';
  assert.equal(canInitiateStayCompletion('accepted', 'not_started', '2026-06-14', today), true);
  assert.equal(canInitiateStayCompletion('accepted', 'not_started', '2026-06-15', today), false);
  assert.equal(isCheckoutDayAwaitingPostCheckout('accepted', 'not_started', '2026-06-15', today), true);
  assert.equal(isCheckoutDayAwaitingPostCheckout('accepted', 'pending', '2026-06-15', today), false);
  assert.equal(canInitiateStayCompletion('pending', 'not_started', '2026-06-14', today), false);
  assert.equal(canInitiateStayCompletion('accepted', 'completed', '2026-06-14', today), false);
});

test('canConfirmStayCompletion requires pending awaiting_confirmation from other participant', () => {
  assert.equal(canConfirmStayCompletion({ status: 'pending', reason: 'awaiting_confirmation', viewerConfirmed: false }), true);
  assert.equal(canConfirmStayCompletion({ status: 'pending', reason: 'awaiting_confirmation', viewerConfirmed: true }), false);
  assert.equal(canConfirmStayCompletion({ status: 'pending', reason: 'disputed', viewerConfirmed: false }), false);
  assert.equal(canConfirmStayCompletion({ status: 'completed', reason: 'completed', viewerConfirmed: true }), false);
});

test('groupHostingRequests keeps section keys, ordering, and computes workflow summary', () => {
  const today = '2026-06-15';
  const requests: WorkflowRequestLike[] = [
    makeRequest({ requestId: 'p2', status: 'pending', startDate: '2026-07-05', endDate: '2026-07-07' }),
    makeRequest({ requestId: 'p1', status: 'pending', startDate: '2026-07-01', endDate: '2026-07-03' }),
    makeRequest({ requestId: 'active-1', status: 'accepted', startDate: '2026-06-14', endDate: '2026-06-17' }),
    makeRequest({ requestId: 'upcoming-1', status: 'accepted', startDate: '2026-08-01', endDate: '2026-08-05' }),
    makeRequest({
      requestId: 'past-confirm',
      status: 'accepted',
      startDate: '2026-05-01',
      endDate: '2026-05-05',
      completion: { status: 'pending', reason: 'awaiting_confirmation', viewerConfirmed: false },
    }),
    makeRequest({
      requestId: 'past-startable',
      status: 'accepted',
      startDate: '2026-06-01',
      endDate: '2026-06-05',
      completion: { status: 'not_started', reason: null, viewerConfirmed: false },
    }),
    makeRequest({
      requestId: 'past-done',
      status: 'accepted',
      startDate: '2026-04-01',
      endDate: '2026-04-05',
      completion: { status: 'completed', reason: 'completed', viewerConfirmed: true },
    }),
    makeRequest({ requestId: 'canc', status: 'cancelled', startDate: '2026-06-20', endDate: '2026-06-22' }),
    makeRequest({ requestId: 'decl', status: 'declined', startDate: '2026-06-18', endDate: '2026-06-19' }),
  ];

  const sections = groupHostingRequests(requests, 'incoming', today);
  assert.deepEqual(sections.map((s) => s.key), ['pending', 'upcoming', 'cancelled', 'declined', 'past']);
  assert.equal(sections[0].title, 'Incoming pending requests');
  assert.deepEqual(sections[0].items.map((i) => i.requestId), ['p1', 'p2']);
  assert.deepEqual(sections[1].items.map((i) => i.requestId), ['active-1', 'upcoming-1']);
  assert.deepEqual(sections[4].items.map((i) => i.requestId), ['past-startable', 'past-confirm', 'past-done']);

  const summary = summarizeRequests(requests, today);
  assert.deepEqual(summary, {
    total: 9,
    pendingCount: 2,
    activeNowCount: 1,
    upcomingCount: 1,
    pastCount: 3,
    cancelledCount: 1,
    declinedCount: 1,
    actionNeededCompletionCount: 2,
    completedCount: 1,
  });
});

test('evaluateHostProfileState enforces active consent matching termsVersion and termsDigest', () => {
  const V = 'host-participation-v1';
  const D = 'digest-v1';

  assert.deepEqual(
    evaluateHostProfileState(null, null, V, D),
    {
      participationStatus: 'not_started',
      hasCurrentConsent: false,
      hasOutdatedConsent: false,
      canPublishProfile: false,
      canManageListings: false,
      isPublic: false,
    },
  );

  assert.deepEqual(
    evaluateHostProfileState(
      { visibility: 'private' },
      { consentState: 'accepted', termsVersion: V, termsDigest: D },
      V,
      D,
    ),
    {
      participationStatus: 'active_private',
      hasCurrentConsent: true,
      hasOutdatedConsent: false,
      canPublishProfile: true,
      canManageListings: true,
      isPublic: false,
    },
  );

  assert.deepEqual(
    evaluateHostProfileState(
      { visibility: 'public' },
      { consentState: 'accepted', termsVersion: V, termsDigest: D },
      V,
      D,
    ),
    {
      participationStatus: 'active_public',
      hasCurrentConsent: true,
      hasOutdatedConsent: false,
      canPublishProfile: true,
      canManageListings: true,
      isPublic: true,
    },
  );

  const withdrawn = evaluateHostProfileState(
    { visibility: 'public' },
    { consentState: 'withdrawn', termsVersion: V, termsDigest: D },
    V,
    D,
  );
  assert.equal(withdrawn.participationStatus, 'consent_withdrawn');
  assert.equal(withdrawn.canPublishProfile, false);
  assert.equal(withdrawn.canManageListings, false);

  const outdated = evaluateHostProfileState(
    { visibility: 'private' },
    { consentState: 'accepted', termsVersion: 'host-participation-v0', termsDigest: D },
    V,
    D,
  );
  assert.equal(outdated.participationStatus, 'terms_outdated');
  assert.equal(outdated.hasOutdatedConsent, true);
  assert.equal(outdated.canPublishProfile, false);
});

test('parseLanguageCodes, areValidLanguageCodes, listing summary & allowed actions', () => {
  assert.deepEqual(parseLanguageCodes(' en, mi , , ja-JP '), ['en', 'mi', 'ja-JP']);
  assert.equal(areValidLanguageCodes(['en', 'mi', 'ja-JP']), true);
  assert.equal(areValidLanguageCodes(['en', 'en']), false);
  assert.equal(areValidLanguageCodes(['English']), false);
  assert.equal(areValidLanguageCodes(Array(11).fill('en')), false);

  assert.deepEqual(
    summarizeHostListings([
      { status: 'draft' },
      { status: 'published' },
      { status: 'published' },
      { status: 'paused' },
      { status: 'archived' },
    ]),
    { total: 5, draft: 1, published: 2, paused: 1, archived: 1 },
  );

  assert.deepEqual(getAllowedHostListingActions('draft'), {
    canEditDraft: true,
    canViewPublic: false,
    actions: ['publish', 'archive'],
  });
  assert.deepEqual(getAllowedHostListingActions('published'), {
    canEditDraft: false,
    canViewPublic: true,
    actions: ['pause', 'archive'],
  });
  assert.deepEqual(getAllowedHostListingActions('paused'), {
    canEditDraft: false,
    canViewPublic: false,
    actions: ['resume', 'archive'],
  });
  assert.deepEqual(getAllowedHostListingActions('archived'), {
    canEditDraft: false,
    canViewPublic: false,
    actions: [],
  });
});

test('createAsyncGenerationTracker prevents stale async responses from overwriting newer ones', () => {
  const tracker = createAsyncGenerationTracker();
  const first = tracker.next();
  assert.equal(tracker.isLatest(first), true);

  const second = tracker.next();
  assert.equal(tracker.isLatest(first), false);
  assert.equal(tracker.isLatest(second), true);

  tracker.invalidate();
  assert.equal(tracker.isLatest(second), false);
});
