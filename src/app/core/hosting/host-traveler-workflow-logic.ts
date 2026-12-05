export type RequestStatus = 'pending' | 'accepted' | 'declined' | 'cancelled';
export type CompletionStatus = 'not_started' | 'pending' | 'completed';
export type CompletionReason =
  | 'awaiting_confirmation'
  | 'disputed'
  | 'response_window_expired'
  | 'completed'
  | null;

export interface WorkflowCompletionLike {
  status: CompletionStatus;
  reason?: CompletionReason;
  viewerConfirmed?: boolean;
}

export interface WorkflowRequestLike {
  requestId: string;
  listingId: string;
  startDate: string;
  endDate: string;
  status: RequestStatus;
  completion: WorkflowCompletionLike;
}

export type AcceptedStayTiming = 'active' | 'upcoming' | 'checkout_today' | 'past';

export type RequestSectionKey = 'pending' | 'upcoming' | 'cancelled' | 'declined' | 'past';

export interface GroupedRequestSection<T extends WorkflowRequestLike> {
  key: RequestSectionKey;
  title: string;
  items: T[];
}

export interface RequestWorkflowSummary {
  total: number;
  pendingCount: number;
  activeNowCount: number;
  upcomingCount: number;
  pastCount: number;
  cancelledCount: number;
  declinedCount: number;
  actionNeededCompletionCount: number;
  completedCount: number;
}

export type HostParticipationStatus =
  | 'not_started'
  | 'active_private'
  | 'active_public'
  | 'consent_withdrawn'
  | 'terms_outdated';

export interface HostProfileSummaryInput {
  visibility: 'private' | 'public';
}

export interface HostConsentSummaryInput {
  consentState: 'accepted' | 'withdrawn';
  termsVersion: string;
  termsDigest: string;
}

export interface HostProfileEvaluation {
  participationStatus: HostParticipationStatus;
  hasCurrentConsent: boolean;
  hasOutdatedConsent: boolean;
  canPublishProfile: boolean;
  canManageListings: boolean;
  isPublic: boolean;
}

export type HostListingStatus = 'draft' | 'published' | 'paused' | 'archived';

export interface ListingSummaryInput {
  status: HostListingStatus;
}

export interface HostListingSummary {
  total: number;
  draft: number;
  published: number;
  paused: number;
  archived: number;
}

export type ListingLifecycleAction = 'publish' | 'pause' | 'resume' | 'archive';

export interface AllowedListingActions {
  canEditDraft: boolean;
  canViewPublic: boolean;
  actions: ListingLifecycleAction[];
}

const LANGUAGE_CODE_PATTERN = /^[a-z]{2,3}(?:-[A-Z]{2})?$/;

export function todayCalendarDate(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function classifyAcceptedStayTiming(
  startDate: string,
  endDate: string,
  todayIso: string,
): AcceptedStayTiming {
  if (endDate < todayIso) return 'past';
  if (endDate === todayIso) return 'checkout_today';
  if (startDate <= todayIso && todayIso < endDate) return 'active';
  return 'upcoming';
}

export function isAcceptedStayActiveNow(
  request: Pick<WorkflowRequestLike, 'status' | 'startDate' | 'endDate'>,
  todayIso: string,
): boolean {
  return request.status === 'accepted'
    && classifyAcceptedStayTiming(request.startDate, request.endDate, todayIso) === 'active';
}

export function canInitiateStayCompletion(
  status: RequestStatus,
  completionStatus: CompletionStatus,
  endDate: string,
  todayIso: string,
): boolean {
  return status === 'accepted'
    && completionStatus === 'not_started'
    && endDate < todayIso;
}

export function isCheckoutDayAwaitingPostCheckout(
  status: RequestStatus,
  completionStatus: CompletionStatus,
  endDate: string,
  todayIso: string,
): boolean {
  return status === 'accepted'
    && completionStatus === 'not_started'
    && endDate === todayIso;
}

export function canConfirmStayCompletion(completion: WorkflowCompletionLike): boolean {
  return completion.status === 'pending'
    && completion.reason === 'awaiting_confirmation'
    && !completion.viewerConfirmed;
}

export function groupHostingRequests<T extends WorkflowRequestLike>(
  requests: readonly T[],
  kind: 'mine' | 'incoming',
  todayIso: string,
): GroupedRequestSection<T>[] {
  const groups: GroupedRequestSection<T>[] = [
    {
      key: 'pending',
      title: kind === 'incoming' ? 'Incoming pending requests' : 'Pending requests',
      items: [],
    },
    { key: 'upcoming', title: 'Upcoming accepted stays', items: [] },
    { key: 'cancelled', title: 'Cancelled stays and requests', items: [] },
    { key: 'declined', title: 'Declined requests', items: [] },
    { key: 'past', title: 'Past-dated accepted stays', items: [] },
  ];

  for (const request of requests) {
    if (request.status === 'pending') {
      groups[0].items.push(request);
    } else if (request.status === 'accepted' && request.endDate <= todayIso) {
      groups[4].items.push(request);
    } else if (request.status === 'accepted') {
      groups[1].items.push(request);
    } else if (request.status === 'cancelled') {
      groups[2].items.push(request);
    } else {
      groups[3].items.push(request);
    }
  }

  for (const group of groups) {
    group.items.sort((first, second) => first.startDate.localeCompare(second.startDate));
  }
  groups[4].items.reverse();
  return groups;
}

export function summarizeRequests<T extends WorkflowRequestLike>(
  requests: readonly T[],
  todayIso: string,
): RequestWorkflowSummary {
  const summary: RequestWorkflowSummary = {
    total: requests.length,
    pendingCount: 0,
    activeNowCount: 0,
    upcomingCount: 0,
    pastCount: 0,
    cancelledCount: 0,
    declinedCount: 0,
    actionNeededCompletionCount: 0,
    completedCount: 0,
  };

  for (const request of requests) {
    if (request.status === 'pending') {
      summary.pendingCount += 1;
      continue;
    }
    if (request.status === 'cancelled') {
      summary.cancelledCount += 1;
      continue;
    }
    if (request.status === 'declined') {
      summary.declinedCount += 1;
      continue;
    }

    if (request.completion.status === 'completed') {
      summary.completedCount += 1;
    } else if (
      canConfirmStayCompletion(request.completion)
      || canInitiateStayCompletion(
        request.status,
        request.completion.status,
        request.endDate,
        todayIso,
      )
    ) {
      summary.actionNeededCompletionCount += 1;
    }

    const timing = classifyAcceptedStayTiming(request.startDate, request.endDate, todayIso);
    if (timing === 'active') {
      summary.activeNowCount += 1;
    } else if (timing === 'upcoming') {
      summary.upcomingCount += 1;
    } else {
      summary.pastCount += 1;
    }
  }

  return summary;
}

export function evaluateHostProfileState(
  profile: HostProfileSummaryInput | null,
  consent: HostConsentSummaryInput | null,
  expectedTermsVersion: string,
  expectedTermsDigest: string,
): HostProfileEvaluation {
  const isAccepted = consent?.consentState === 'accepted';
  const hasCurrentConsent = Boolean(
    isAccepted
    && consent.termsVersion === expectedTermsVersion
    && consent.termsDigest === expectedTermsDigest,
  );
  const hasOutdatedConsent = Boolean(isAccepted && !hasCurrentConsent);

  if (!profile) {
    return {
      participationStatus: 'not_started',
      hasCurrentConsent,
      hasOutdatedConsent,
      canPublishProfile: false,
      canManageListings: false,
      isPublic: false,
    };
  }

  if (!isAccepted) {
    return {
      participationStatus: 'consent_withdrawn',
      hasCurrentConsent: false,
      hasOutdatedConsent: false,
      canPublishProfile: false,
      canManageListings: false,
      isPublic: profile.visibility === 'public',
    };
  }

  if (hasOutdatedConsent) {
    return {
      participationStatus: 'terms_outdated',
      hasCurrentConsent: false,
      hasOutdatedConsent: true,
      canPublishProfile: false,
      canManageListings: false,
      isPublic: profile.visibility === 'public',
    };
  }

  return {
    participationStatus: profile.visibility === 'public' ? 'active_public' : 'active_private',
    hasCurrentConsent: true,
    hasOutdatedConsent: false,
    canPublishProfile: true,
    canManageListings: true,
    isPublic: profile.visibility === 'public',
  };
}

export function parseLanguageCodes(raw: string): string[] {
  return raw
    .split(',')
    .map((language) => language.trim())
    .filter(Boolean);
}

export function areValidLanguageCodes(codes: readonly string[]): boolean {
  return codes.length <= 10
    && codes.every((code) => LANGUAGE_CODE_PATTERN.test(code))
    && new Set(codes).size === codes.length;
}

export function summarizeHostListings(listings: readonly ListingSummaryInput[]): HostListingSummary {
  const summary: HostListingSummary = {
    total: listings.length,
    draft: 0,
    published: 0,
    paused: 0,
    archived: 0,
  };
  for (const item of listings) {
    summary[item.status] += 1;
  }
  return summary;
}

export function getAllowedHostListingActions(status: HostListingStatus): AllowedListingActions {
  switch (status) {
    case 'draft':
      return { canEditDraft: true, canViewPublic: false, actions: ['publish', 'archive'] };
    case 'published':
      return { canEditDraft: false, canViewPublic: true, actions: ['pause', 'archive'] };
    case 'paused':
      return { canEditDraft: false, canViewPublic: false, actions: ['resume', 'archive'] };
    case 'archived':
      return { canEditDraft: false, canViewPublic: false, actions: [] };
  }
}

export interface AsyncGenerationTracker {
  next(): number;
  isLatest(token: number): boolean;
  invalidate(): void;
}

export function createAsyncGenerationTracker(): AsyncGenerationTracker {
  let latestToken = 0;
  return {
    next() {
      latestToken += 1;
      return latestToken;
    },
    isLatest(token: number) {
      return token === latestToken;
    },
    invalidate() {
      latestToken += 1;
    },
  };
}
