import { Routes } from '@angular/router';
import {
  appealsAccessGuard,
  accountLifecycleGuard,
  appealsReviewerGuard,
  authenticatedGuard,
  dashboardGuard,
  staffAdministrationGuard,
  supportCaseStaffGuard,
  trustSafetyStaffGuard,
  welcomeGuard,
} from './core/auth/auth.guard';
import { authenticationRoutes } from './features/authentication/authentication.routes';
import { onboardingRoutes } from './features/onboarding/onboarding.routes';

export const routes: Routes = [
  {
    path: '',
    canActivate: [welcomeGuard],
    loadComponent: () =>
      import('./features/home/home-page.component').then(
        (module) => module.HomePageComponent,
      ),
  },
  {
    path: 'explore',
    loadComponent: () =>
      import('./features/discovery/discovery-page.component').then(
        (module) => module.DiscoveryPageComponent,
      ),
  },
  {
    path: 'assistant',
    loadComponent: () =>
      import('./features/assistant/assistant-page.component').then(
        (module) => module.AssistantPageComponent,
      ),
  },
  {
    path: 'listings/:listingId',
    loadComponent: () =>
      import('./features/discovery/public-listing-detail-page.component').then(
        (module) => module.PublicListingDetailPageComponent,
      ),
  },
  {
    path: 'messages',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/messages/conversation-list-page.component').then(
        (module) => module.ConversationListPageComponent,
      ),
  },
  {
    path: 'messages/:conversationId',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/messages/conversation-detail-page.component').then(
        (module) => module.ConversationDetailPageComponent,
      ),
  },
  {
    path: 'notifications',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/notifications/notification-list-page.component').then(
        (module) => module.NotificationListPageComponent,
      ),
  },
  {
    path: 'account/trust/report',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/trust/trust-report-page.component').then(
        (module) => module.TrustReportPageComponent,
      ),
  },
  {
    path: 'account/support',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/support/member-support-page.component').then(
        (module) => module.MemberSupportPageComponent,
      ),
  },
  {
    path: 'account/appeals',
    canActivate: [appealsAccessGuard],
    loadComponent: () =>
      import('./features/trust/member-appeals-page.component').then(
        (module) => module.MemberAppealsPageComponent,
      ),
  },
  {
    path: 'community',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/trust/member-discovery-page.component').then(
        (module) => module.MemberDiscoveryPageComponent,
      ),
  },
  {
    path: 'community/posts/:postId',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/community/community-post-detail-page.component').then(
        (module) => module.CommunityPostDetailPageComponent,
      ),
  },
  {
    path: 'community/posts',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/community/community-posts-page.component').then(
        (module) => module.CommunityPostsPageComponent,
      ),
  },
  {
    path: 'community/feed',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/community/community-feed-page.component').then(
        (module) => module.CommunityFeedPageComponent,
      ),
  },
  {
    path: 'community/:username',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/trust/member-profile-page.component').then(
        (module) => module.MemberProfilePageComponent,
      ),
  },
  {
    path: 'staff/support/cases',
    canActivate: [authenticatedGuard, supportCaseStaffGuard],
    loadComponent: () =>
      import('./features/support/support-case-operations-page.component').then(
        (module) => module.SupportCaseOperationsPageComponent,
      ),
  },
  {
    path: 'staff/trust/access',
    canActivate: [authenticatedGuard, staffAdministrationGuard],
    loadComponent: () =>
      import('./features/trust/staff-roles-page.component').then(
        (module) => module.StaffRolesPageComponent,
      ),
  },
  {
    path: 'staff/trust/cases',
    canActivate: [authenticatedGuard, trustSafetyStaffGuard],
    loadComponent: () =>
      import('./features/trust/moderation-cases-page.component').then(
        (module) => module.ModerationCasesPageComponent,
      ),
  },
  {
    path: 'staff/trust/appeals',
    canActivate: [authenticatedGuard, appealsReviewerGuard],
    loadComponent: () =>
      import('./features/trust/appeal-review-page.component').then(
        (module) => module.AppealReviewPageComponent,
      ),
  },
  {
    path: 'account/privacy',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/account/privacy-page.component').then(
        (module) => module.PrivacyPageComponent,
      ),
  },
  {
    path: 'account/lifecycle',
    canActivate: [accountLifecycleGuard],
    loadComponent: () =>
      import('./features/account/account-lifecycle-page.component').then(
        (module) => module.AccountLifecyclePageComponent,
      ),
  },
  {
    path: 'account/blocked-users',
    canActivate: [authenticatedGuard],
    loadComponent: () =>
      import('./features/trust/blocked-users-page.component').then(
        (module) => module.BlockedUsersPageComponent,
      ),
  },
  {
    path: 'requests',
    canActivate: [authenticatedGuard],
    children: [
      {
        path: 'new/:listingId',
        loadComponent: () => import('./features/requests/request-form-page.component').then((m) => m.RequestFormPageComponent),
      },
      {
        path: 'mine',
        data: { kind: 'mine' },
        loadComponent: () => import('./features/requests/request-list-page.component').then((m) => m.RequestListPageComponent),
      },
      {
        path: 'incoming',
        data: { kind: 'incoming' },
        loadComponent: () => import('./features/requests/request-list-page.component').then((m) => m.RequestListPageComponent),
      },
      {
        path: ':requestId',
        loadComponent: () => import('./features/requests/request-detail-page.component').then((m) => m.RequestDetailPageComponent),
      },
    ],
  },
  { path: 'auth', children: authenticationRoutes },
  {
    path: 'onboarding',
    children: onboardingRoutes,
  },
  {
    path: 'hosting',
    canActivate: [authenticatedGuard],
    loadChildren: () =>
      import('./features/hosting/hosting.routes').then(
        (module) => module.hostingRoutes,
      ),
  },
  {
    path: 'dashboard',
    canActivate: [authenticatedGuard, dashboardGuard],
    loadComponent: () =>
      import('./features/dashboard/dashboard-page.component').then(
        (module) => module.DashboardPageComponent,
      ),
  },
  {
    path: 'privacy',
    loadComponent: () =>
      import('./features/legal/privacy-policy-page.component').then(
        (module) => module.PrivacyPolicyPageComponent,
      ),
  },
  {
    path: 'terms',
    loadComponent: () =>
      import('./features/legal/terms-of-service-page.component').then(
        (module) => module.TermsOfServicePageComponent,
      ),
  },
  {
    path: 'openstay-status',
    loadComponent: () =>
      import('./features/status/openstay-status-page.component').then(
        (module) => module.OpenstayStatusPageComponent,
      ),
  },
  { path: '**', redirectTo: '' },
];
