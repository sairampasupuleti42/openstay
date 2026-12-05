import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { CommunityPostOwnerView } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';
import { AuthService } from '../../core/auth/auth.service';

const maximumBodyBytes = 2048;
const pendingStoragePrefix = 'openstay.community.pending-create.';

@Component({
  selector: 'app-community-posts-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './community-posts-page.component.html',
  styleUrl: './community-posts-page.component.scss',
})
export class CommunityPostsPageComponent implements OnInit {
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  private readonly service = inject(CommunityService);
  private readonly auth = inject(AuthService);
  private readonly destroyRef = inject(DestroyRef);
  private memberUid: string | null = null;
  private memberGeneration = 0;
  private storageAvailable = false;
  readonly loading = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly listError = signal('');
  readonly listRetryMore = signal(false);
  readonly message = signal('');
  readonly posts = signal<CommunityPostOwnerView[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly hasMore = signal(false);
  readonly selectedPostId = signal<string | null>(null);
  readonly confirmedPostId = signal<string | null>(null);
  readonly body = this.formBuilder.control('');
  readonly bodyBytes = signal(0);
  readonly bodyInvalid = signal(false);
  readonly pendingCreate = signal<{ body: string; key: string } | null>(null);

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.memberGeneration++;
    });
  }

  ngOnInit(): void {
    this.auth.user$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((user) => {
      const uid = user?.uid ?? null;
      if (uid === this.memberUid) return;
      this.memberUid = uid;
      this.memberGeneration++;
      this.pendingCreate.set(null);
      this.body.reset('');
      this.bodyBytes.set(0);
      this.selectedPostId.set(null);
      this.posts.set([]);
      this.nextCursor.set(null);
      this.hasMore.set(false);
      this.loading.set(false);
      this.saving.set(false);
      this.listError.set('');
      this.message.set('');
      this.error.set('');
      this.storageAvailable = false;
      if (!uid) return;
      this.restorePendingCreate(uid);
      void this.loadPosts();
    });
  }

  private restorePendingCreate(uid: string): void {
    try {
      const stored = sessionStorage.getItem(pendingStoragePrefix + uid);
      if (stored) {
        const value: unknown = JSON.parse(stored);
        if (!value || typeof value !== 'object'
            || !('body' in value) || typeof value.body !== 'string'
            || !value.body.trim() || new TextEncoder().encode(value.body).length > maximumBodyBytes
            || !('key' in value) || typeof value.key !== 'string'
            || !/^[A-Za-z0-9_-]{16,128}$/.test(value.key)) {
          throw new Error('Invalid pending draft.');
        }
        this.pendingCreate.set({ body: value.body, key: value.key });
        this.body.setValue(value.body);
        this.bodyBytes.set(new TextEncoder().encode(value.body).length);
      }
      this.storageAvailable = true;
    } catch {
      this.error.set('Draft recovery storage is unavailable or invalid. New drafts cannot be saved safely in this tab.');
    }
  }

  updateBody(event: Event): void {
    if (event.target instanceof HTMLTextAreaElement) {
      this.body.setValue(event.target.value);
      this.bodyBytes.set(new TextEncoder().encode(event.target.value.trim()).length);
      this.bodyInvalid.set(false);
    }
  }

  edit(post: CommunityPostOwnerView): void {
    if (post.status === 'deleted' || this.saving() || this.pendingCreate()) return;
    this.selectedPostId.set(post.postId);
    this.confirmedPostId.set(null);
    this.body.setValue(post.body);
    this.bodyBytes.set(new TextEncoder().encode(post.body).length);
    this.bodyInvalid.set(false);
    this.message.set(post.status === 'published'
      ? 'Editing your post. Saving changes keeps its current community audience.'
      : 'Editing your private draft.');
    this.error.set('');
  }

  newDraft(): void {
    if (this.saving() || this.pendingCreate()) return;
    this.selectedPostId.set(null);
    this.confirmedPostId.set(null);
    this.body.reset('');
    this.bodyBytes.set(0);
    this.bodyInvalid.set(false);
    this.message.set('');
    this.error.set('');
  }

  async saveDraft(): Promise<void> {
    if (this.saving()) return;
    const body = this.body.value.trim();
    this.bodyBytes.set(new TextEncoder().encode(body).length);
    if (!body || this.bodyBytes() > maximumBodyBytes) {
      this.body.markAsTouched();
      this.bodyInvalid.set(true);
      this.error.set('Enter post text within the 2 KiB limit.');
      return;
    }
    this.bodyInvalid.set(false);
    if (!this.selectedPostId() && (!this.memberUid || !this.storageAvailable)) {
      this.error.set('Draft recovery storage is unavailable. New drafts cannot be saved safely in this tab.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    const generation = this.memberGeneration;
    try {
      const selectedPostId = this.selectedPostId();
      const pending = selectedPostId ? null : this.pendingCreate() ?? { body, key: crypto.randomUUID() };
      const uid = this.memberUid;
      if (pending && uid) {
        try {
          sessionStorage.setItem(pendingStoragePrefix + uid, JSON.stringify(pending));
        } catch {
          this.error.set('Draft recovery storage is unavailable. The draft was not sent.');
          return;
        }
        this.pendingCreate.set(pending);
      }
      const post = pending
        ? await this.service.createDraft(pending.body, pending.key)
        : await this.service.updateDraft(selectedPostId!, body, crypto.randomUUID());
      if (generation !== this.memberGeneration) return;
      if (pending && uid) {
        try {
          sessionStorage.removeItem(pendingStoragePrefix + uid);
        } catch {
          this.error.set('The draft was saved, but its recovery record could not be cleared. Retry to finish recovery.');
          return;
        }
      }
      this.pendingCreate.set(null);
      this.selectedPostId.set(post.postId);
      this.body.setValue(post.body);
      this.replacePost(post);
      this.message.set(post.status === 'published'
        ? 'Your changes were saved. This post remains visible to eligible signed-in Openstay members.'
        : 'Your private draft was saved.');
    } catch (error) {
      if (generation === this.memberGeneration) this.error.set(this.service.errorMessage(error));
    } finally {
      if (generation === this.memberGeneration) this.saving.set(false);
    }
  }

  discardPendingCreate(): void {
    if (this.saving() || !this.pendingCreate()
        || !window.confirm('The draft may already have been saved. Starting over could create a duplicate. Continue?')) {
      return;
    }
    try {
      if (!this.memberUid) throw new Error('No signed-in member.');
      sessionStorage.removeItem(pendingStoragePrefix + this.memberUid);
    } catch {
      this.error.set('The recovery record could not be cleared. Try again before starting over.');
      return;
    }
    this.pendingCreate.set(null);
    this.error.set('');
  }

  async publish(post: CommunityPostOwnerView): Promise<void> {
    if (this.saving() || post.status !== 'draft' || this.confirmedPostId() !== post.postId) return;
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    const generation = this.memberGeneration;
    try {
      const saved = await this.service.publish(post.postId, crypto.randomUUID());
      if (generation !== this.memberGeneration) return;
      this.replacePost(saved);
      this.confirmedPostId.set(null);
      this.message.set('Your post is now visible to eligible signed-in Openstay members.');
    } catch (error) {
      if (generation === this.memberGeneration) this.error.set(this.service.errorMessage(error));
    } finally {
      if (generation === this.memberGeneration) this.saving.set(false);
    }
  }

  confirmPublish(postId: string, event: Event): void {
    if (event.target instanceof HTMLInputElement) {
      this.confirmedPostId.set(event.target.checked ? postId : null);
    }
  }

  async unpublish(post: CommunityPostOwnerView): Promise<void> {
    if (this.saving() || post.status !== 'published') return;
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    const generation = this.memberGeneration;
    try {
      const saved = await this.service.unpublish(post.postId, crypto.randomUUID());
      if (generation !== this.memberGeneration) return;
      this.replacePost(saved);
      this.message.set('Your post is private again. Publish it only after confirming its audience.');
    } catch (error) {
      if (generation === this.memberGeneration) this.error.set(this.service.errorMessage(error));
    } finally {
      if (generation === this.memberGeneration) this.saving.set(false);
    }
  }

  async delete(post: CommunityPostOwnerView): Promise<void> {
    if (this.saving() || post.status === 'deleted'
        || !window.confirm('Delete this post? It will immediately become unavailable to ordinary readers.')) {
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    const generation = this.memberGeneration;
    try {
      const saved = await this.service.delete(post.postId, crypto.randomUUID());
      if (generation !== this.memberGeneration) return;
      this.replacePost(saved);
      if (this.selectedPostId() === post.postId) {
        this.selectedPostId.set(null);
        this.body.reset('');
        this.bodyBytes.set(0);
        this.bodyInvalid.set(false);
      }
      this.message.set('The post was deleted and is no longer available to readers.');
    } catch (error) {
      if (generation === this.memberGeneration) this.error.set(this.service.errorMessage(error));
    } finally {
      if (generation === this.memberGeneration) this.saving.set(false);
    }
  }

  async loadPosts(more = false): Promise<void> {
    if (this.loading() || (more && !this.nextCursor())) return;
    this.loading.set(true);
    this.listError.set('');
    this.listRetryMore.set(more);
    const generation = this.memberGeneration;
    try {
      const page = await this.service.listMine(more ? this.nextCursor() : null);
      if (generation !== this.memberGeneration) return;
      this.posts.set(more ? [...this.posts(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      if (generation === this.memberGeneration) this.listError.set(this.service.errorMessage(error));
    } finally {
      if (generation === this.memberGeneration) this.loading.set(false);
    }
  }

  private replacePost(post: CommunityPostOwnerView): void {
    this.posts.update((posts) => {
      const index = posts.findIndex((item) => item.postId === post.postId);
      if (index < 0) return [post, ...posts];
      return posts.map((item) => item.postId === post.postId ? post : item);
    });
  }
}
