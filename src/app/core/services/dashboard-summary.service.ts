import { Injectable, Injector, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { Auth } from '@angular/fire/auth';
import { Firestore } from '@angular/fire/firestore';
import {
  HOST_PARTICIPATION_TERMS_DIGEST,
  HOST_PARTICIPATION_TERMS_VERSION,
} from '../models/host-profile.model';
import {
  HostListingSummary,
  HostProfileEvaluation,
  RequestWorkflowSummary,
  evaluateHostProfileState,
} from '../hosting/host-traveler-workflow-logic';
import { HostProfileService } from './host-profile.service';
import { NotificationService } from './notification.service';
import { environment } from '../../../environments/environment';

interface ServerDashboardSummary {
  travellerRequests: RequestWorkflowSummary | null;
  incomingRequests: RequestWorkflowSummary | null;
  listings: HostListingSummary | null;
  unreadMessages: number | null;
  warnings: string[];
}

export interface DashboardSummary {
  hostEvaluation: HostProfileEvaluation;
  hostDisplayName: string | null;
  listings: HostListingSummary | null;
  travellerRequests: RequestWorkflowSummary | null;
  incomingRequests: RequestWorkflowSummary | null;
  unreadNotifications: number | null;
  unreadMessages: number | null;
  warnings: string[];
}

@Injectable({ providedIn: 'root' })
export class DashboardSummaryService {
  private readonly injector = inject(Injector);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  async loadForCurrentUser(): Promise<DashboardSummary | null> {
    const app = this.injector.get(FirebaseApp, null);
    const uid = this.injector.get(Auth, null)?.currentUser?.uid;
    const firestore = this.injector.get(Firestore, null);
    if (!app || !firestore || !uid) {
      return null;
    }

    const hostProfiles = this.injector.get(HostProfileService);
    const notificationsService = this.injector.get(NotificationService);
    const warnings: string[] = [];

    const [profileResult, consentResult, summaryResult, notifResult] = await Promise.allSettled([
      hostProfiles.getOwnProfile(true),
      hostProfiles.getOwnConsentState(true),
      this.loadServerSummary(),
      notificationsService.unreadCount(uid),
    ]);

    const profile = profileResult.status === 'fulfilled' ? profileResult.value : null;
    if (profileResult.status === 'rejected') {
      warnings.push('Could not load your host profile status.');
    }

    const consent = consentResult.status === 'fulfilled' ? consentResult.value : null;
    if (consentResult.status === 'rejected') {
      warnings.push('Could not load your host consent status.');
    }

    const hostEvaluation = evaluateHostProfileState(
      profile ? { visibility: profile.visibility } : null,
      consent
        ? {
          consentState: consent.consentState,
          termsVersion: consent.termsVersion,
          termsDigest: consent.termsDigest,
        }
        : null,
      HOST_PARTICIPATION_TERMS_VERSION,
      HOST_PARTICIPATION_TERMS_DIGEST,
    );

    let serverSummary: ServerDashboardSummary | null = null;
    if (summaryResult.status === 'fulfilled') {
      serverSummary = summaryResult.value;
      warnings.push(...serverSummary.warnings);
    } else {
      warnings.push('Could not load your dashboard summaries.');
    }

    let unreadNotifications: number | null = null;
    if (notifResult.status === 'fulfilled') {
      unreadNotifications = notifResult.value;
    } else {
      warnings.push('Could not load unread notifications count.');
    }

    return {
      hostEvaluation,
      hostDisplayName: profile?.displayName ?? null,
      listings: serverSummary?.listings ?? null,
      travellerRequests: serverSummary?.travellerRequests ?? null,
      incomingRequests: serverSummary?.incomingRequests ?? null,
      unreadNotifications,
      unreadMessages: serverSummary?.unreadMessages ?? null,
      warnings,
    };
  }

  private async loadServerSummary(): Promise<ServerDashboardSummary> {
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      const app = this.injector.get(FirebaseApp);
      this.functions = sdk.getFunctions(app, 'us-central1');
      if (environment.useEmulators) {
        sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
      }
    }
    return (await sdk.httpsCallable<Record<string, never>, ServerDashboardSummary>(
      this.functions,
      'getMyDashboardSummary',
    )({})).data;
  }
}
