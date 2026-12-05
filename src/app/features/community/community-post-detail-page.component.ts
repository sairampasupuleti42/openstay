import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { distinctUntilChanged, map } from 'rxjs';
import { CommunityComment, CommunityPostEngagement, CommunityPostView } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';

@Component({
  selector: 'app-community-post-detail-page',
  imports: [DatePipe, RouterLink],
  templateUrl: './community-post-detail-page.component.html',
  styleUrl: './community-post-detail-page.component.scss',
})
export class CommunityPostDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly service = inject(CommunityService);
  private readonly destroyRef = inject(DestroyRef);
  private activePostId = '';
  private requestGeneration = 0;
  readonly loading = signal(true);
  readonly error = signal('');
  readonly post = signal<CommunityPostView | null>(null);
  readonly engagement = signal<CommunityPostEngagement | null>(null);
  readonly comments = signal<CommunityComment[]>([]);
  readonly commentsCursor = signal<string | null>(null);
  readonly hasMoreComments = signal(false);
  readonly commentsLoading = signal(false);
  readonly commentsError = signal('');
  readonly commentActionError = signal('');
  readonly commentBody = signal('');
  readonly commentBytes = signal(0);
  readonly commentSaving = signal(false);
  readonly pendingComment = signal<{ body: string; key: string } | null>(null);
  readonly editingCommentId = signal<string | null>(null);
  readonly editBody = signal('');
  readonly editSaving = signal(false);

  constructor() {
    this.destroyRef.onDestroy(() => {
      this.requestGeneration++;
    });
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(
      map((params) => params.get('postId') ?? ''),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((postId) => {
      this.activePostId = postId;
      this.comments.set([]);
      this.commentsCursor.set(null);
      this.hasMoreComments.set(false);
      this.commentsLoading.set(false);
      this.commentSaving.set(false);
      this.editSaving.set(false);
      this.commentsError.set('');
      this.engagement.set(null);
      this.commentBody.set('');
      this.commentBytes.set(0);
      this.pendingComment.set(null);
      if (!postId) {
        this.loading.set(false);
        this.error.set('This community post is unavailable.');
        return;
      }
      void this.load(postId);
    });
  }

  async retry(): Promise<void> {
    if (this.activePostId) await this.load(this.activePostId);
  }

  private async load(postId: string): Promise<void> {
    const requestGeneration = ++this.requestGeneration;
    this.loading.set(true);
    this.error.set('');
    this.post.set(null);
    try {
      const post = await this.service.get(postId);
      if (requestGeneration === this.requestGeneration) {
        this.post.set(post);
        void this.loadEngagement(postId, requestGeneration);
        void this.loadComments(postId, false, requestGeneration);
      }
    } catch (error) {
      if (requestGeneration === this.requestGeneration) {
        this.error.set(this.service.errorMessage(error));
      }
    } finally {
      if (requestGeneration === this.requestGeneration) this.loading.set(false);
    }
  }

    updateCommentBody(event: Event): void {
      if (!(event.target instanceof HTMLTextAreaElement)) return;
      this.commentBody.set(event.target.value);
      this.commentBytes.set(new TextEncoder().encode(event.target.value.trim()).length);
    }

    updateEditBody(event: Event): void {
      if (event.target instanceof HTMLTextAreaElement) {
        this.editBody.set(event.target.value);
      }
    }

    async retryComments(): Promise<void> {
      if (this.activePostId) await this.loadComments(this.activePostId);
    }

    async loadMoreComments(): Promise<void> {
      if (!this.activePostId || !this.hasMoreComments() || !this.commentsCursor()) return;
      await this.loadComments(this.activePostId, true);
    }

    async toggleLike(): Promise<void> {
      const post = this.post();
      const engagement = this.engagement();
      if (!post || !engagement) return;
      this.commentActionError.set('');
      try {
        const result = await this.service.react(post.postId, !engagement.likedByMe, crypto.randomUUID());
        this.engagement.update((current) => current ? {
          ...current,
          likedByMe: result.liked,
          reactionCount: Math.max(0, current.reactionCount + (result.liked ? 1 : -1)),
        } : current);
      } catch (error) {
        this.commentActionError.set(this.service.errorMessage(error));
      }
    }

    async createComment(): Promise<void> {
      const post = this.post();
      const body = this.commentBody().trim();
      const bytes = new TextEncoder().encode(body).length;
      this.commentBytes.set(bytes);
      if (!post || !body || bytes > 2048 || this.commentSaving()) return;
      const pending = this.pendingComment() ?? { body, key: crypto.randomUUID() };
      if (pending.body !== body && this.pendingComment()) {
        this.commentActionError.set('Retry the pending comment before changing its text.');
        return;
      }
      this.pendingComment.set(pending);
      this.commentSaving.set(true);
      this.commentActionError.set('');
      const generation = this.requestGeneration;
      try {
        await this.service.createComment(post.postId, pending.body, pending.key);
        if (generation !== this.requestGeneration) return;
        this.commentBody.set('');
        this.commentBytes.set(0);
        this.pendingComment.set(null);
        await this.loadComments(post.postId);
        this.engagement.update((current) => current
          ? { ...current, commentCount: current.commentCount + 1 }
          : current);
      } catch (error) {
        if (generation === this.requestGeneration) {
          this.commentActionError.set(this.service.errorMessage(error));
        }
      } finally {
        if (generation === this.requestGeneration) this.commentSaving.set(false);
      }
    }

    beginEdit(comment: CommunityComment): void {
      if (!comment.own || this.editSaving()) return;
      this.editingCommentId.set(comment.commentId);
      this.editBody.set(comment.body);
      this.commentActionError.set('');
    }

    cancelEdit(): void {
      this.editingCommentId.set(null);
      this.editBody.set('');
    }

    async saveEdit(comment: CommunityComment): Promise<void> {
      const body = this.editBody().trim();
      if (!body || new TextEncoder().encode(body).length > 2048 || this.editSaving()) return;
      this.editSaving.set(true);
      this.commentActionError.set('');
      try {
        const result = await this.service.updateComment(
          comment.postId, comment.commentId, body, crypto.randomUUID(),
        );
        this.comments.update((items) => items.map((item) => item.commentId === comment.commentId
          ? { ...item, body: result.body, updatedAt: new Date().toISOString() }
          : item));
        this.cancelEdit();
      } catch (error) {
        this.commentActionError.set(this.service.errorMessage(error));
      } finally {
        this.editSaving.set(false);
      }
    }

    async deleteComment(comment: CommunityComment): Promise<void> {
      if (!comment.own || !window.confirm('Delete your comment?')) return;
      this.commentActionError.set('');
      try {
        await this.service.deleteComment(comment.postId, comment.commentId, crypto.randomUUID());
        this.comments.update((items) => items.filter((item) => item.commentId !== comment.commentId));
        this.engagement.update((current) => current
          ? { ...current, commentCount: Math.max(0, current.commentCount - 1) }
          : current);
      } catch (error) {
        this.commentActionError.set(this.service.errorMessage(error));
      }
    }

    private async loadEngagement(postId: string, generation = this.requestGeneration): Promise<void> {
      try {
        const result = await this.service.postEngagement(postId);
        if (generation === this.requestGeneration) this.engagement.set(result);
      } catch (error) {
        if (generation === this.requestGeneration) {
          this.commentActionError.set(this.service.errorMessage(error));
        }
      }
    }

    private async loadComments(
      postId: string,
      more = false,
      generation = this.requestGeneration,
    ): Promise<void> {
      if (this.commentsLoading()) return;
      this.commentsLoading.set(true);
      this.commentsError.set('');
      try {
        const page = await this.service.comments(postId, more ? this.commentsCursor() : null);
        if (generation !== this.requestGeneration) return;
        this.comments.update((items) => more ? [...items, ...page.items] : page.items);
        this.commentsCursor.set(page.nextCursor);
        this.hasMoreComments.set(page.hasMore);
      } catch (error) {
        if (generation === this.requestGeneration) this.commentsError.set(this.service.errorMessage(error));
      } finally {
        if (generation === this.requestGeneration) this.commentsLoading.set(false);
      }
  }
}
