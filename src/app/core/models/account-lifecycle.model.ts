export type AccountLifecycleStatus =
  | 'active'
  | 'suspended'
  | 'deactivated'
  | 'deletion_pending'
  | 'deleted'
  | 'unknown';

export type AccountLifecycleBlockerCode =
  | 'pending_requests'
  | 'open_stays'
  | 'stay_review_required'
  | 'active_restriction'
  | 'open_appeal'
  | 'account_suspended';

export interface AccountLifecycleBlocker {
  code: AccountLifecycleBlockerCode;
  count: number | null;
}

export interface AccountLifecycle {
  status: AccountLifecycleStatus;
  canDeactivate: boolean;
  canReactivate: boolean;
  canRequestDeletion: boolean;
  blockers: AccountLifecycleBlocker[];
  deletion: {
    requestedAt: string | null;
    scheduledAt: string | null;
    requestId: string | null;
    canCancel: boolean;
  } | null;
}
