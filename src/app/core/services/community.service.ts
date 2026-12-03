import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { environment } from '../../../environments/environment';
import { backendErrorMessage } from '../errors/backend-error-message';
import {
  CommunityPostOwnerView,
  CommunityPostPage,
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
