import { DatePipe } from '@angular/common';
import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatButtonModule } from '@angular/material/button';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { CommunityFeedPost } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';

type FeedKind = 'following' | 'discover';

@Component({
  selector: 'app-community-feed-page',
  imports: [DatePipe, MatButtonModule, RouterLink],
  templateUrl: './community-feed-page.component.html',
  styleUrl: './community-feed-page.component.scss',
})
export class CommunityFeedPageComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly service = inject(CommunityService);
  private readonly destroyRef = inject(DestroyRef);
  private generation = 0;
  private uid = '';
  readonly feed = signal<FeedKind>('discover');
  readonly items = signal<CommunityFeedPost[]>([]);
  readonly cursor = signal<string | null>(null);
  readonly hasMore = signal(false);
  readonly loading = signal(true);
  readonly loadingMore = signal(false);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly busyPosts = signal<Set<string>>(new Set());

  ngOnInit(): void {
    this.auth.user$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((user) => {
      const nextUid = user?.uid ?? '';
      if (nextUid === this.uid) return;
      this.uid = nextUid;
      this.generation++;
      this.items.set([]);
      this.cursor.set(null);
      this.hasMore.set(false);
      if (nextUid) void this.load('discover');
      else this.loading.set(false);
    });
  }

  async selectFeed(feed: FeedKind): Promise<void> {
    if (this.feed() === feed && this.items().length) return;
    await this.load(feed);
  }

  async retry(): Promise<void> {
    await this.load(this.feed());
  }

  async loadMore(): Promise<void> {
    if (!this.hasMore() || !this.cursor() || this.loadingMore()) return;
    this.loadingMore.set(true);
    this.error.set('');
    const generation = this.generation;
    try {
      const page = await this.service.feed(this.feed(), this.cursor());
      if (generation !== this.generation) return;
      this.items.update((items) => [...items, ...page.items]);
      this.cursor.set(page.nextCursor);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      if (generation === this.generation) this.error.set(this.service.errorMessage(error));
    } finally {
      if (generation === this.generation) this.loadingMore.set(false);
    }
  }

  async toggleFollow(post: CommunityFeedPost): Promise<void> {
    if (post.own || this.isBusy(post.postId)) return;
    this.setBusy(post.postId, true);
    this.actionError.set('');
    try {
      const result = await this.service.follow(
        post.author.username,
        !post.isFollowed,
        crypto.randomUUID(),
      );
      this.items.update((items) => items.map((item) =>
        item.postId === post.postId ? { ...item, isFollowed: result.following } : item));
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
    } finally {
      this.setBusy(post.postId, false);
    }
  }

  async toggleLike(post: CommunityFeedPost): Promise<void> {
    if (this.isBusy(post.postId)) return;
    this.setBusy(post.postId, true);
    this.actionError.set('');
    try {
      const result = await this.service.react(post.postId, !post.likedByMe, crypto.randomUUID());
      this.items.update((items) => items.map((item) => item.postId === post.postId
        ? {
          ...item,
          likedByMe: result.liked,
          reactionCount: Math.max(0, item.reactionCount + (result.liked ? 1 : -1)),
        }
        : item));
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
    } finally {
      this.setBusy(post.postId, false);
    }
  }

  private async load(feed: FeedKind): Promise<void> {
    const generation = ++this.generation;
    this.feed.set(feed);
    this.items.set([]);
    this.cursor.set(null);
    this.hasMore.set(false);
    this.loading.set(true);
    this.loadingMore.set(false);
    this.error.set('');
    this.actionError.set('');
    try {
      const page = await this.service.feed(feed, null);
      if (generation !== this.generation) return;
      this.items.set(page.items);
      this.cursor.set(page.nextCursor);
      this.hasMore.set(page.hasMore);
    } catch (error) {
      if (generation === this.generation) this.error.set(this.service.errorMessage(error));
    } finally {
      if (generation === this.generation) this.loading.set(false);
    }
  }

  private isBusy(postId: string): boolean {
    return this.busyPosts().has(postId);
  }

  private setBusy(postId: string, busy: boolean): void {
    this.busyPosts.update((items) => {
      const next = new Set(items);
      if (busy) next.add(postId);
      else next.delete(postId);
      return next;
    });
  }
}
