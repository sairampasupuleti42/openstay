import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { Auth } from '@angular/fire/auth';
import { Firestore, collection, limit, onSnapshot, query, where } from '@angular/fire/firestore';
import { environment } from '../../../environments/environment';
import { backendErrorMessage } from '../errors/backend-error-message';
import {
  OperationType,
  handleFirestoreError,
  isFirestorePermissionError,
} from '../errors/firestore-error';
import {
  HostingRequestDetails,
  HostingRequestInput,
  HostingRequestPage,
  StayCompletionState,
} from '../models/hosting-request.model';
import { BrowserCacheService } from '../cache/browser-cache.service';
import { stayRequestCacheKey } from '../cache/browser-cache-logic';

@Injectable({ providedIn: 'root' })
export class HostingRequestService {
  private readonly app = inject(FirebaseApp);
  private readonly auth = inject(Auth, { optional: true });
  private readonly firestore = inject(Firestore);
  private readonly cache = inject(BrowserCacheService);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  watchAcceptedForListing(
    uid: string,
    listingId: string,
    next: (requestId: string | null) => void,
    error: (error: unknown) => void,
  ): () => void {
    const accepted = query(
      collection(this.firestore, 'hostingRequests'),
      where('travellerUid', '==', uid),
      where('listingId', '==', listingId),
      where('status', '==', 'accepted'),
      limit(1),
    );
    return onSnapshot(
      accepted,
      (snapshot) => next(snapshot.docs[0]?.id ?? null),
      (snapshotError) => {
        if (isFirestorePermissionError(snapshotError)) {
          try {
            handleFirestoreError(this.auth, snapshotError, OperationType.LIST, 'hostingRequests');
          } catch (formattedError) {
            error(formattedError);
          }
          return;
        }
        error(snapshotError);
      },
    );
  }

  watchPendingForListing(
    uid: string,
    listingId: string,
    next: (requestId: string | null) => void,
    error: (error: unknown) => void,
  ): () => void {
    const pending = query(
      collection(this.firestore, 'hostingRequests'),
      where('travellerUid', '==', uid),
      where('listingId', '==', listingId),
      where('status', '==', 'pending'),
      limit(1),
    );
    return onSnapshot(
      pending,
      (snapshot) => next(snapshot.docs[0]?.id ?? null),
      (snapshotError) => {
        if (isFirestorePermissionError(snapshotError)) {
          try {
            handleFirestoreError(this.auth, snapshotError, OperationType.LIST, 'hostingRequests');
          } catch (formattedError) {
            error(formattedError);
          }
          return;
        }
        error(snapshotError);
      },
    );
  }

  async create(input: HostingRequestInput): Promise<{ requestId: string }> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<HostingRequestInput, { requestId: string }>(functions, 'createHostingRequest')(input)).data;
  }

  async list(kind: 'mine' | 'incoming', cursor: string | null): Promise<HostingRequestPage> {
    const { sdk, functions } = await this.getFunctions();
    const name = kind === 'mine' ? 'listTravellerHostingRequests' : 'listHostHostingRequests';
    return (await sdk.httpsCallable<{ cursor: string | null }, HostingRequestPage>(functions, name)({ cursor })).data;
  }

  async details(requestId: string, forceRefresh = false): Promise<HostingRequestDetails> {
    const uid = this.currentUid();
    const cacheKey = uid ? stayRequestCacheKey(requestId, uid) : null;
    if (!forceRefresh && cacheKey) {
      const cached = this.cache.get<HostingRequestDetails>(cacheKey);
      if (cached) return cached;
    }

    const { sdk, functions } = await this.getFunctions();
    const result = await sdk.httpsCallable<{ requestId: string }, HostingRequestDetails>(
      functions,
      'getHostingRequest',
    )({ requestId });
    if (result.data && cacheKey) {
      this.cache.set(cacheKey, result.data);
    }
    return result.data;
  }

  async decide(requestId: string, action: 'accept' | 'decline' | 'cancel'): Promise<void> {
    const { sdk, functions } = await this.getFunctions();
    await sdk.httpsCallable<{ requestId: string; action: typeof action }, { status: string }>(
      functions, 'decideHostingRequest',
    )({ requestId, action });
    this.clearCachedRequest(requestId);
  }

  async initiateCompletion(requestId: string): Promise<StayCompletionState> {
    const res = await this.completionCall('initiateStayCompletion', requestId);
    this.clearCachedRequest(requestId);
    return res;
  }

  async confirmCompletion(requestId: string): Promise<StayCompletionState> {
    const res = await this.completionCall('confirmStayCompletion', requestId);
    this.clearCachedRequest(requestId);
    return res;
  }

  async disputeCompletion(requestId: string): Promise<StayCompletionState> {
    const res = await this.completionCall('disputeStayCompletion', requestId);
    this.clearCachedRequest(requestId);
    return res;
  }

  async submitReview(
    requestId: string,
    rating: number,
    text: string,
  ): Promise<{ reviewId: string; submitted: true }> {
    const { sdk, functions } = await this.getFunctions();
    const data = (await sdk.httpsCallable<
      { requestId: string; rating: number; text?: string },
      { reviewId: string; submitted: true }
    >(functions, 'submitStayReview')({
      requestId,
      rating,
      ...(text.trim() ? { text } : {}),
    })).data;
    this.clearCachedRequest(requestId);
    return data;
  }

  errorMessage(error: unknown): string {
    return backendErrorMessage(error);
  }

  private async getFunctions() {
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      this.functions = sdk.getFunctions(this.app, 'us-central1');
      if (environment.useEmulators) sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
    }
    return { sdk, functions: this.functions };
  }

  private async completionCall(
    name: 'initiateStayCompletion' | 'confirmStayCompletion' | 'disputeStayCompletion',
    requestId: string,
  ): Promise<StayCompletionState> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<
      { requestId: string },
      StayCompletionState
    >(functions, name)({ requestId })).data;
  }

  private currentUid(): string | null {
    const uid = this.auth?.currentUser?.uid?.trim();
    return uid ? uid : null;
  }

  private clearCachedRequest(requestId: string): void {
    const uid = this.currentUid();
    if (uid) {
      this.cache.remove(stayRequestCacheKey(requestId, uid));
    }
    this.cache.remove(stayRequestCacheKey(requestId));
  }
}
