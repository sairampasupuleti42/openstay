import { Injectable, Injector, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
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
  summarizeHostListings,
  summarizeRequests,
  todayCalendarDate,
} from '../hosting/host-traveler-workflow-logic';
import { ConversationService } from './conversation.service';
import { HostProfileService } from './host-profile.service';
import { HostingRequestService } from './hosting-request.service';
import { ListingService } from './listing.service';
import { NotificationService } from './notification.service';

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

const EMPTY_LISTING_SUMMARY: HostListingSummary = {
  total: 0,
  draft: 0,
  published: 0,
  paused: 0,
  archived: 0,
};

@Injectable({ providedIn: 'root' })
export class DashboardSummaryService {
  private readonly injector = inject(Injector);

  async loadForUser(uid: string): Promise<DashboardSummary | null> {
    if (!uid) return null;
    const app = this.injector.get(FirebaseApp, null);
    const firestore = this.injector.get(Firestore, null);
    if (!app || !firestore) {
      return null;
    }

    const hostProfiles = this.injector.get(HostProfileService);
    const listingsService = this.injector.get(ListingService);
    const requestService = this.injector.get(HostingRequestService);
    const notificationsService = this.injector.get(NotificationService);
    const conversationService = this.injector.get(ConversationService);
    const today = todayCalendarDate();
    const warnings: string[] = [];

    const [profileResult, consentResult, mineResult, notifResult, convResult] = await Promise.allSettled([
      hostProfiles.getOwnProfile(true),
      hostProfiles.getOwnConsentState(true),
      requestService.list('mine', null),
      notificationsService.unreadCount(uid),
      conversationService.list(null),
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

    let listingsSummary: HostListingSummary | null = EMPTY_LISTING_SUMMARY;
    let incomingSummary: RequestWorkflowSummary | null = summarizeRequests([], today);

    if (profile) {
      const [ownListingsResult, incomingResult] = await Promise.allSettled([
        listingsService.getOwnListings(20),
        requestService.list('incoming', null),
      ]);

      if (ownListingsResult.status === 'fulfilled') {
        listingsSummary = summarizeHostListings(ownListingsResult.value);
      } else {
        listingsSummary = null;
        warnings.push('Could not load your host listings summary.');
      }

      if (incomingResult.status === 'fulfilled') {
        incomingSummary = summarizeRequests(incomingResult.value.items, today);
      } else {
        incomingSummary = null;
        warnings.push('Could not load incoming hosting requests.');
      }
    }

    let travellerRequests: RequestWorkflowSummary | null = null;
    if (mineResult.status === 'fulfilled') {
      travellerRequests = summarizeRequests(mineResult.value.items, today);
    } else {
      warnings.push('Could not load your travel requests.');
    }

    let unreadNotifications: number | null = null;
    if (notifResult.status === 'fulfilled') {
      unreadNotifications = notifResult.value;
    } else {
      warnings.push('Could not load unread notifications count.');
    }

    let unreadMessages: number | null = null;
    if (convResult.status === 'fulfilled') {
      unreadMessages = convResult.value.items.reduce(
        (total, item) => total + (Number.isFinite(item.unreadCount) ? item.unreadCount : 0),
        0,
      );
    } else {
      warnings.push('Could not load unread messages count.');
    }

    return {
      hostEvaluation,
      hostDisplayName: profile?.displayName ?? null,
      listings: listingsSummary,
      travellerRequests,
      incomingRequests: incomingSummary,
      unreadNotifications,
      unreadMessages,
      warnings,
    };
  }
}
