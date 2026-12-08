import { initializeApp } from 'firebase-admin/app';

initializeApp();

export {
  createAuthChallenge,
  establishGoogleSession,
  purgeExpiredSessionRecords,
  reauthenticateGoogleSession,
  reauthenticatePasswordSession,
  registerWithPasswordSession,
  revokeAllUserSessions,
  revokeCurrentSession,
  signInWithPasswordSession,
} from './auth/sessions.js';

export { getMyDataExportPage } from './account/data-export.js';
export { saveOwnMemberProfile } from './account/member-profile.js';
export {
  listMyMemberSupportRequests,
  submitMemberSupportRequest,
  addSupportCaseNote,
  assignSupportCase,
  getSupportCase,
  getSupportCaseMetrics,
  listSupportCaseNotes,
  listSupportCases,
  updateSupportCaseStatus,
} from './support/member-support.js';
export { purgeExpiredSupportCases } from './support/retention.js';
export {
  cancelMyAccountDeletion,
  deactivateMyAccount,
  getMyAccountLifecycle,
  processAccountDeletionRequest,
  reactivateMyAccount,
  requestMyAccountDeletion,
  resumeAccountDeletions,
} from './account/account-lifecycle.js';
export {
  acceptHostParticipation,
  withdrawHostParticipation,
} from './hosting/host-participation.js';
export { saveOwnHostProfile } from './hosting/host-profile.js';
export {
  archiveListing,
  pauseListing,
  publishListing,
  resumeListing,
} from './hosting/listing-lifecycle.js';
export {
  getPublicListingDetails,
  searchPublishedListings,
} from './hosting/public-listings.js';
export { pauseListingsOnAccountSuspension } from './hosting/account-suspension.js';
export {
  createHostingRequest,
  listTravellerHostingRequests,
  listHostHostingRequests,
  getHostingRequest,
  decideHostingRequest,
} from './hosting/hosting-requests.js';
export {
  initiateStayCompletion,
  confirmStayCompletion,
  disputeStayCompletion,
  submitStayReview,
  expireStayCompletionWindows,
} from './hosting/stay-completion.js';
export {
  openConversation,
  sendConversationMessage,
  listConversations,
  markConversationRead,
  reactToConversationMessage,
  deleteConversationMessage,
} from './hosting/conversations.js';
export { getMyDashboardSummary } from './hosting/dashboard-summary.js';
export {
  notifyHostingRequestCreated,
  notifyHostingRequestTransition,
  notifyNewConversationMessage,
  markNotificationRead,
  markAllNotificationsRead,
  purgeExpiredNotifications,
} from './hosting/notifications.js';
export {
  blockUser,
  blockRequestParticipant,
  unblockUser,
  listBlockedUsers,
} from './trust/blocking.js';
export {
  applyModerationRestriction,
  listStaffRoles,
  revokeModerationRestriction,
  setStaffRole,
} from './trust-safety/policy.js';
export {
  addModerationCaseNote,
  getModerationCase,
  getTrustSafetyAccess,
  listModerationCases,
  listMyTrustReports,
  submitTrustReport,
  updateModerationCase,
} from './trust-safety/reports.js';
export {
  listMyCommunityModerationDecisions,
  moderateCommunityContent,
} from './trust-safety/community-moderation.js';
export {
  listMyStayReviewModerationDecisions,
  moderateStayReview,
} from './trust-safety/review-moderation.js';
export {
  claimAppealForReview,
  decideModerationAppeal,
  getMyModerationAppeal,
  listMyAppealableDecisions,
  listAppealsForReview,
  listMyModerationAppeals,
  submitModerationAppeal,
} from './trust-safety/appeals.js';
export {
  getMemberDiscoveryConsent,
  getDiscoverableMemberProfile,
  searchDiscoverableMembers,
  setMemberDiscoveryConsent,
  setMemberDiscoveryVisibility,
  syncMemberDiscoveryProjection,
  syncMemberDiscoveryRestrictions,
  syncMemberDiscoverySettings,
} from './trust-safety/discovery.js';
export {
  purgeExpiredTrustSafetyRecords,
  setModerationCaseLegalHold,
} from './trust-safety/retention.js';
export {
  createCommunityPostDraft,
  deleteCommunityPost,
  getCommunityPost,
  listMyCommunityPosts,
  publishCommunityPost,
  unpublishCommunityPost,
  updateCommunityPostDraft,
} from './community/posts.js';
export {
  createCommunityComment,
  deleteCommunityComment,
  getCommunityFeed,
  getCommunityNotificationPreferences,
  getCommunityPostEngagement,
  listCommunityComments,
  setCommunityFollow,
  setCommunityNotificationPreferences,
  setCommunityReaction,
  updateCommunityComment,
} from './community/engagement.js';
