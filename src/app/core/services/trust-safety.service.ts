import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { Auth } from '@angular/fire/auth';
import { AuthService } from '../auth/auth.service';
import { environment } from '../../../environments/environment';
import { backendErrorMessage } from '../errors/backend-error-message';
import {
  MemberDiscoveryFilters,
  MemberDiscoveryPage,
  MemberSupportRequest,
  MemberSupportRequestInput,
  AppealableDecision,
  DiscoverableMemberProfileResponse,
  MemberDiscoveryVisibility,
  MemberDiscoveryVisibilityField,
  ModerationAppeal,
  ModerationAppealReviewSummary,
  ModerationAppealSummary,
  ReporterReport,
  RestrictionScope,
  SupportCase,
  SupportCaseMetrics,
  SupportCaseNote,
  SupportCaseStatus,
  SupportCaseSummary,
  TrustReportInput,
  TrustSafetyAccess,
  TrustSafetyCase,
  TrustSafetyCaseSummary,
} from '../models/trust-safety.model';

@Injectable({ providedIn: 'root' })
export class TrustSafetyService {
  private readonly app = inject(FirebaseApp);
  private readonly auth = inject(AuthService);
  private readonly firebaseAuth = inject(Auth);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  submitReport(input: TrustReportInput): Promise<{ reportId: string; caseId: string; status: string }> {
    return this.call('submitTrustReport', input);
  }

  submitSupportRequest(input: MemberSupportRequestInput): Promise<{ requestId: string; status: string }> {
    return this.call('submitMemberSupportRequest', input);
  }

  listSupportRequests(cursor: string | null): Promise<{
    items: MemberSupportRequest[];
    nextCursor: string | null;
  }> {
    return this.call('listMyMemberSupportRequests', { cursor });
  }

  listSupportCases(cursor: string | null, status?: SupportCaseStatus): Promise<{
    items: SupportCaseSummary[];
    nextCursor: string | null;
  }> {
    return this.call('listSupportCases', { cursor, ...(status ? { status } : {}) });
  }

  getSupportCase(caseId: string): Promise<SupportCase> {
    return this.call('getSupportCase', { caseId });
  }

  listSupportCaseNotes(caseId: string, cursor: string): Promise<{
    items: SupportCaseNote[];
    nextCursor: string | null;
  }> {
    return this.call('listSupportCaseNotes', { caseId, cursor });
  }

  assignSupportCase(input: {
    caseId: string;
    assigneeUid: string | null;
    reason: string;
  }): Promise<{ caseId: string; assignedTo: string | null; changed: boolean }> {
    return this.call('assignSupportCase', input);
  }

  updateSupportCaseStatus(input: {
    caseId: string;
    expectedStatus: SupportCaseStatus;
    status: SupportCaseStatus;
    reason: string;
  }): Promise<{ caseId: string; status: SupportCaseStatus }> {
    return this.call('updateSupportCaseStatus', input);
  }

  addSupportCaseNote(
    caseId: string,
    note: string,
    idempotencyKey: string,
  ): Promise<{ caseId: string; noteId: string }> {
    return this.call('addSupportCaseNote', { caseId, note, idempotencyKey });
  }

  getSupportCaseMetrics(): Promise<SupportCaseMetrics> {
    return this.call('getSupportCaseMetrics', {});
  }

  listReports(cursor: string | null): Promise<{ items: ReporterReport[]; nextCursor: string | null }> {
    return this.call('listMyTrustReports', { cursor });
  }

  getStaffAccess(): Promise<TrustSafetyAccess> {
    return this.call('getTrustSafetyAccess', {});
  }

  listStaffRoles(cursor: string | null): Promise<{
    items: { uid: string; role: NonNullable<TrustSafetyAccess['role']>; assignedAt: string | null }[];
    nextCursor: string | null;
  }> {
    return this.call('listStaffRoles', { cursor });
  }

  setStaffRole(input: {
    targetUid: string;
    role: TrustSafetyAccess['role'];
    reason: string;
    idempotencyKey: string;
  }): Promise<{ changed: boolean; role: TrustSafetyAccess['role'] }> {
    return this.call('setStaffRole', input);
  }

  setCaseLegalHold(input: {
    caseId: string;
    held: boolean;
    reason: string;
    idempotencyKey: string;
  }): Promise<{ caseId: string; held: boolean }> {
    return this.call('setModerationCaseLegalHold', input);
  }

  moderateCommunityContent(input: {
    caseId: string;
    action: 'remove' | 'restore';
    reason: string;
    idempotencyKey: string;
  }): Promise<{ actionId: string; action: 'remove' | 'restore' }> {
    return this.call('moderateCommunityContent', input);
  }

  moderateStayReview(input: {
    caseId: string;
    action: 'hide' | 'restore';
    reason: string;
    idempotencyKey: string;
  }): Promise<{ actionId: string; action: 'hide' | 'restore' }> {
    return this.call('moderateStayReview', input);
  }

  listMyStayReviewModerationDecisions(): Promise<{
    items: {
      decisionActionId: string;
      rating: number;
      text: string | null;
      status: string;
      outcome: string | null;
      appealDeadline: string;
      canAppeal: boolean;
      createdAt: string;
    }[];
  }> {
    return this.call('listMyStayReviewModerationDecisions', {});
  }

  listMyCommunityModerationDecisions(): Promise<{
    items: {
      decisionActionId: string;
      targetType: 'communityPost' | 'communityComment';
      targetId: string;
      reason: string;
      body: string | null;
      status: string;
      appealDeadline: string;
      canAppeal: boolean;
      createdAt: string;
    }[];
  }> {
    return this.call('listMyCommunityModerationDecisions', {});
  }

  listCases(
    cursor: string | null,
    status?: string,
  ): Promise<{ items: TrustSafetyCaseSummary[]; nextCursor: string | null }> {
    return this.call('listModerationCases', { cursor, ...(status ? { status } : {}) });
  }

  getCase(caseId: string): Promise<TrustSafetyCase> {
    return this.call('getModerationCase', { caseId });
  }

  updateCase(input: {
    caseId: string;
    status: string;
    assignTo?: string;
    resolution?: 'substantiated' | 'unsubstantiated';
  }): Promise<{ caseId: string; status: string; assignedTo: string }> {
    return this.call('updateModerationCase', input);
  }

  addCaseNote(caseId: string, note: string): Promise<{ noteId: string }> {
    return this.call('addModerationCaseNote', { caseId, note });
  }

  applyRestriction(input: {
    targetUid: string;
    scope: RestrictionScope;
    level: 1 | 2 | 3 | 4 | 5;
    reason: string;
    caseId: string;
    idempotencyKey: string;
  }): Promise<{ actionId: string; restrictionId: string | null }> {
    return this.call('applyModerationRestriction', input);
  }

  revokeRestriction(input: {
    targetUid: string;
    scope: RestrictionScope;
    restrictionId: string;
    reason: string;
    caseId: string;
    idempotencyKey: string;
  }): Promise<{ revoked: boolean }> {
    return this.call('revokeModerationRestriction', input);
  }

  submitAppeal(input: {
    decisionActionId: string;
    reason: string;
    additionalEvidence?: string;
    idempotencyKey: string;
  }): Promise<{ appealId: string; status: string }> {
    return this.call('submitModerationAppeal', input);
  }

  listAppeals(cursor: string | null): Promise<{
    items: ModerationAppealSummary[];
    nextCursor: string | null;
  }> {
    return this.call('listMyModerationAppeals', { cursor });
  }

  listAppealableDecisions(cursor: string | null): Promise<{
    items: AppealableDecision[];
    nextCursor: string | null;
  }> {
    return this.call('listMyAppealableDecisions', { cursor });
  }

  getAppeal(appealId: string): Promise<ModerationAppeal> {
    return this.call('getMyModerationAppeal', { appealId });
  }

  listAppealsForReview(cursor: string | null): Promise<{
    items: ModerationAppealReviewSummary[];
    nextCursor: string | null;
  }> {
    return this.call('listAppealsForReview', { cursor });
  }

  claimAppeal(appealId: string): Promise<{ appealId: string; status: string }> {
    return this.call('claimAppealForReview', { appealId });
  }

  decideAppeal(input: {
    appealId: string;
    outcome: 'upheld' | 'overturned' | 'modified';
    level?: number;
    reason: string;
    idempotencyKey: string;
  }): Promise<{ appealId: string; outcome: string; replacementRestrictionId: string | null }> {
    return this.call('decideModerationAppeal', input);
  }

  setDiscoveryConsent(enabled: boolean, idempotencyKey: string): Promise<{ enabled: boolean }> {
    return this.call('setMemberDiscoveryConsent', { enabled, idempotencyKey });
  }

  getDiscoveryConsent(): Promise<{ enabled: boolean; visibility: MemberDiscoveryVisibility }> {
    return this.call('getMemberDiscoveryConsent', {});
  }

  setDiscoveryVisibility(
    field: MemberDiscoveryVisibilityField,
    visible: boolean,
  ): Promise<{ visibility: MemberDiscoveryVisibility }> {
    return this.call('setMemberDiscoveryVisibility', { field, visible });
  }

  searchMembers(
    filters: MemberDiscoveryFilters,
    pageSize: number,
    cursor: string | null,
  ): Promise<MemberDiscoveryPage> {
    return this.call('searchDiscoverableMembers', { filters, pageSize, cursor });
  }

  getMemberProfile(username: string): Promise<DiscoverableMemberProfileResponse | null> {
    return this.call('getDiscoverableMemberProfile', { username });
  }

  errorMessage(error: unknown): string {
    return backendErrorMessage(error);
  }

  private async call<Input, Output>(name: string, input: Input): Promise<Output> {
    const user = await this.auth.requireCurrentUser();
    const { sdk, functions } = await this.getFunctions();
    if (this.firebaseAuth.currentUser?.uid !== user.uid) {
      throw new Error('AUTH_ACCOUNT_CHANGED');
    }
    const result = await sdk.httpsCallable<Input, Output>(functions, name)(input);
    if (this.firebaseAuth.currentUser?.uid !== user.uid) {
      throw new Error('AUTH_ACCOUNT_CHANGED');
    }
    return result.data;
  }

  private async getFunctions() {
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      this.functions = sdk.getFunctions(this.app, 'us-central1');
      if (environment.useEmulators) {
        sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
      }
    }
    return { sdk, functions: this.functions };
  }
}
