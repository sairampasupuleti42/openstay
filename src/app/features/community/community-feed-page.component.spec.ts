import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { AuthService } from '../../core/auth/auth.service';
import { CommunityFeedPage } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';
import { CommunityFeedPageComponent } from './community-feed-page.component';

describe('CommunityFeedPageComponent', () => {
  const post = {
    postId: 'a'.repeat(64),
    body: 'A community travel note.',
    author: { displayName: 'Community Member', username: 'community_member' },
    createdAt: '2026-12-03T12:00:00.000Z',
    publishedAt: '2026-12-03T12:00:00.000Z',
    reactionCount: 2,
    commentCount: 1,
    likedByMe: false,
    isFollowed: false,
    own: false,
    comments: [{
      commentId: 'b'.repeat(64),
      body: 'A helpful comment.',
      authorDisplayName: 'Another Member',
      createdAt: '2026-12-03T12:01:00.000Z',
    }],
  };
  const page: CommunityFeedPage = { items: [post], hasMore: false, nextCursor: null };

  async function createPage(service: object) {
    const user$ = new BehaviorSubject<{ uid: string } | null>({ uid: 'member-one' });
    await TestBed.configureTestingModule({
      imports: [CommunityFeedPageComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: { user$ } },
        { provide: CommunityService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CommunityFeedPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, user$ };
  }

  it('renders discoverable posts and updates follow and like controls from server responses', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'community-action-key' });
    const service = {
      feed: vi.fn().mockResolvedValue(page),
      follow: vi.fn().mockResolvedValue({ following: true }),
      react: vi.fn().mockResolvedValue({ liked: true }),
      errorMessage: (error: unknown) => String(error),
    };
    const { fixture } = await createPage(service);
    expect(service.feed).toHaveBeenCalledWith('discover', null);
    expect(fixture.nativeElement.textContent).toContain(post.body);
    expect(fixture.nativeElement.textContent).toContain('A helpful comment.');

    await fixture.componentInstance.toggleFollow(post);
    await fixture.componentInstance.toggleLike(post);
    fixture.detectChanges();

    expect(service.follow).toHaveBeenCalledWith('community_member', true, 'community-action-key');
    expect(service.react).toHaveBeenCalledWith(post.postId, true, 'community-action-key');
    expect(fixture.componentInstance.items()[0].isFollowed).toBe(true);
    expect(fixture.componentInstance.items()[0].likedByMe).toBe(true);
    expect(fixture.componentInstance.items()[0].reactionCount).toBe(3);
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('surfaces feed errors and retries without showing a success-shaped empty state', async () => {
    const service = {
      feed: vi.fn().mockRejectedValueOnce(new Error('Feed unavailable')).mockResolvedValue(page),
      errorMessage: (error: unknown) => String(error),
    };
    const { fixture } = await createPage(service);
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('Feed unavailable');
    expect(fixture.nativeElement.textContent).not.toContain('No discoverable community posts');

    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.feed).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).toContain(post.body);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    fixture.destroy();
  });
});
