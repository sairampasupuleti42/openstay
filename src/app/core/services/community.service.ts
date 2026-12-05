import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { environment } from '../../../environments/environment';
import { backendErrorMessage } from '../errors/backend-error-message';
import {
  CommunityCommentPage,
  CommunityFeedPage,
  CommunityNotificationPreferences,
  CommunityPostOwnerView,
  CommunityPostPage,
  CommunityPostEngagement,
  CommunityPostView,
} from '../models/community.model';

@Injectable({ providedIn: 'root' })
export class CommunityService {
  private readonly app = inject(FirebaseApp);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  createDraft(body: string, idempotencyKey: string): Promise<CommunityPostOwnerView> {
    return this.call('createCommunityPostDraft', { body, idempotencyKey });
  }

  updateDraft(postId: string, body: string, idempotencyKey: string): Promise<CommunityPostOwnerView> {
    return this.call('updateCommunityPostDraft', { postId, body, idempotencyKey });
  }

  publish(postId: string, idempotencyKey: string): Promise<CommunityPostOwnerView> {
    return this.call('publishCommunityPost', { postId, confirmed: true, idempotencyKey });
  }

  unpublish(postId: string, idempotencyKey: string): Promise<CommunityPostOwnerView> {
    return this.call('unpublishCommunityPost', { postId, idempotencyKey });
  }

  delete(postId: string, idempotencyKey: string): Promise<CommunityPostOwnerView> {
    return this.call('deleteCommunityPost', { postId, idempotencyKey });
  }

  get(postId: string): Promise<CommunityPostView> {
    return this.call('getCommunityPost', { postId });
  }

  listMine(cursor: string | null): Promise<CommunityPostPage> {
    return this.call('listMyCommunityPosts', { cursor });
  }

  feed(feed: 'following' | 'discover', cursor: string | null): Promise<CommunityFeedPage> {
    return this.call('getCommunityFeed', { feed, cursor });
  }

  postEngagement(postId: string): Promise<CommunityPostEngagement> {
    return this.call('getCommunityPostEngagement', { postId });
  }

  follow(targetUsername: string, following: boolean, idempotencyKey: string): Promise<{ following: boolean }> {
    return this.call('setCommunityFollow', { targetUsername, following, idempotencyKey });
  }

  react(postId: string, liked: boolean, idempotencyKey: string): Promise<{ liked: boolean }> {
    return this.call('setCommunityReaction', { postId, liked, idempotencyKey });
  }

  comments(postId: string, cursor: string | null): Promise<CommunityCommentPage> {
    return this.call('listCommunityComments', { postId, cursor });
  }

  createComment(postId: string, body: string, idempotencyKey: string): Promise<{
    commentId: string;
    postId: string;
    body: string;
  }> {
    return this.call('createCommunityComment', { postId, body, idempotencyKey });
  }

  updateComment(
    postId: string,
    commentId: string,
    body: string,
    idempotencyKey: string,
  ): Promise<{ commentId: string; postId: string; body: string }> {
    return this.call('updateCommunityComment', { postId, commentId, body, idempotencyKey });
  }

  deleteComment(
    postId: string,
    commentId: string,
    idempotencyKey: string,
  ): Promise<{ commentId: string; postId: string; deleted: boolean }> {
    return this.call('deleteCommunityComment', { postId, commentId, idempotencyKey });
  }

  notificationPreferences(): Promise<CommunityNotificationPreferences> {
    return this.call('getCommunityNotificationPreferences', {});
  }

  updateNotificationPreferences(
    preferences: CommunityNotificationPreferences,
  ): Promise<CommunityNotificationPreferences> {
    return this.call('setCommunityNotificationPreferences', preferences);
  }

  errorMessage(error: unknown): string {
    return backendErrorMessage(error);
  }

  private async call<Input, Output>(name: string, input: Input): Promise<Output> {
    const { sdk, functions } = await this.getFunctions();
    return (await sdk.httpsCallable<Input, Output>(functions, name)(input)).data;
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
