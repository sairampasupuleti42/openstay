export type TrustReportCategory =
  | 'SAFETY'
  | 'FRAUD'
  | 'IDENTITY'
  | 'BEHAVIOUR'
  | 'LISTING'
  | 'OTHER';

export type TrustReportTargetType =
  | 'user'
  | 'listing'
  | 'hostingRequest'
  | 'conversationMessage'
  | 'stayReview'
  | 'communityPost'
  | 'communityComment';

export interface TrustReportInput {
  targetType: TrustReportTargetType;
  targetId: string;
  category: TrustReportCategory;
  description: string;
  idempotencyKey: string;
  rateLimitOverrideReason?: string;
}

export interface ReporterReport {
  reportId: string;
  status: string;
  createdAt: string;
}

export interface MemberSupportRequestInput {
  message: string;
  idempotencyKey: string;
}

export type SupportCaseStatus =
  | 'submitted'
  | 'in_progress'
  | 'waiting_for_member'
  | 'resolved'
  | 'closed';

export interface MemberSupportRequest {
  requestId: string;
  message: string;
  status: SupportCaseStatus;
  createdAt: string;
  statusUpdatedAt?: string | null;
}

export interface SupportCaseSummary {
  caseId: string;
  status: SupportCaseStatus;
  assignedTo: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface SupportCaseNote {
  noteId: string;
  actorUid: string;
  note: string;
  createdAt: string;
}

export interface SupportCase extends SupportCaseSummary {
  message: string;
  statusUpdatedAt: string | null;
  closedAt: string | null;
  notes: SupportCaseNote[];
  nextNotesCursor: string | null;
}

export type SupportCaseMetrics = {
  available: false;
} | {
  available: true;
  openCases: number;
  statusDistribution: {
    submitted: number;
    in_progress: number;
    resolved: number;
    closed: number;
  };
  workload: {
    assigned: number;
    unassigned: number;
  };
}

export interface TrustSafetyCaseSummary {
  caseId: string;
  targetType: TrustReportTargetType;
  status: string;
  reportCount: number;
  assignedTo: string | null;
  updatedAt: string;
}

export interface TrustSafetyCase extends TrustSafetyCaseSummary {
  targetId?: string;
  targetUid?: string;
  legalHold?: boolean;
  communityContent?: { status: string; body: string | null } | null;
  stayReview?: { status: string; rating: number; text: string | null } | null;
  actions?: {
    actionId: string;
    action: string;
    reason: string;
    scope: string | null;
    level: number | null;
    createdAt: string | null;
    evidenceBody?: string | null;
  }[];
  actionsTruncated?: boolean;
  reports?: {
    reportId: string;
    category: TrustReportCategory;
    description: string;
    status: string;
    createdAt: string | null;
  }[];
  notes?: {
    noteId: string;
    actorUid: string;
    note: string;
    createdAt: string | null;
  }[];
  restrictions?: {
    restrictionId: string;
    scope: RestrictionScope;
    level: number;
    reason: string;
    expiresAt: string | null;
  }[];
}

export type RestrictionScope =
  | 'HOSTING'
  | 'MESSAGING'
  | 'DISCOVERY'
  | 'FULL_ACCOUNT';

export interface ModerationAppealSummary {
  appealId: string;
  status: string;
  submittedAt: string;
}

export interface ModerationAppeal extends ModerationAppealSummary {
  reason: string;
  outcome: string | null;
  decisionReason: string | null;
}

export interface ModerationAppealReviewSummary extends ModerationAppealSummary {
  caseId: string;
  reason: string;
  decision: {
    action: string;
    reason: string;
    scope: string | null;
    level: number | null;
  };
  additionalEvidence?: string | null;
  contentEvidence?: string | null;
  targetType?: 'communityPost' | 'communityComment' | 'stayReview';
  targetId?: string;
  reviewRating?: number | null;
}

export interface AppealableDecision {
  decisionActionId: string;
  action: 'warning_issued' | 'restriction_applied' | 'community_content_removed' | 'stay_review_hidden';
  scope: string | null;
  level: number;
  reason: string;
  restrictionEndsAt: string | null;
  createdAt: string;
  targetType?: 'communityPost' | 'communityComment' | 'stayReview';
  targetId?: string;
  body?: string | null;
  appealDeadline?: string;
}

export interface DiscoverableMember {
  uid: string;
  displayName: string;
  username: string;
  photoURL?: string;
  bio?: string;
  city?: string;
  country?: string;
  roles?: string[];
  languages?: string[];
  interests?: string[];
}

export type MemberDiscoveryVisibilityField =
  | 'photoURL'
  | 'bio'
  | 'city'
  | 'country'
  | 'roles'
  | 'languages'
  | 'interests';

export type MemberDiscoveryVisibility = Record<MemberDiscoveryVisibilityField, boolean>;

export interface DiscoverableMemberProfile {
  displayName: string;
  username: string;
  photoURL?: string;
  bio?: string;
  city?: string;
  country?: string;
  roles?: string[];
  languages?: string[];
  interests?: string[];
}

export interface MemberCredibilitySummary {
  reviewCount: number;
  averageRating: number | null;
}

export interface DiscoverableMemberProfileResponse {
  profile: DiscoverableMemberProfile;
  credibility: MemberCredibilitySummary;
}

export interface MemberDiscoveryFilters {
  city?: string;
  country?: string;
  role?: 'traveller' | 'host';
}

export interface MemberDiscoveryPage {
  items: DiscoverableMember[];
  hasMore: boolean;
  nextCursor: string | null;
}

export interface TrustSafetyAccess {
  role: 'SUPER_ADMIN' | 'MODERATOR' | 'SUPPORT' | 'APPEALS_REVIEWER' | null;
  canReviewCases: boolean;
  canManageCases: boolean;
  canReviewAppeals: boolean;
  canManageStaff: boolean;
}
