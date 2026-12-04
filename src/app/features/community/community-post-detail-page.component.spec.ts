import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { CommunityPostView } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';
import { CommunityPostDetailPageComponent } from './community-post-detail-page.component';
import { routes } from '../../app.routes';

describe('CommunityPostDetailPageComponent', () => {
  const post: CommunityPostView = {
    postId: 'a'.repeat(64),
    body: 'A member-only travel note.',
    status: 'published',
    audience: 'community',
    createdAt: '2026-12-03T12:00:00.000Z',
    updatedAt: '2026-12-03T12:01:00.000Z',
    publishedAt: '2026-12-03T12:00:00.000Z',
    author: { displayName: 'Community Member', username: 'community_member' },
  };

  async function createPage(service: object) {
    await TestBed.configureTestingModule({
      imports: [CommunityPostDetailPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap: of(convertToParamMap({ postId: post.postId })) },
        },
        { provide: CommunityService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CommunityPostDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('renders the authorized post details and links to private reporting', async () => {
    const service = {
      get: vi.fn().mockResolvedValue(post),
      postEngagement: vi.fn().mockResolvedValue({
        reactionCount: 0, commentCount: 0, likedByMe: false, commentPreview: [],
      }),
      comments: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    expect(service.get).toHaveBeenCalledWith(post.postId);
    expect(fixture.nativeElement.textContent).toContain(post.body);
    expect(fixture.nativeElement.textContent).toContain('@community_member');
    expect(fixture.nativeElement.textContent).toContain('Updated');

    const reportLink = fixture.nativeElement.querySelector('.report-link') as HTMLAnchorElement;
    expect(reportLink.textContent).toContain('Report this post privately');
    expect(reportLink.getAttribute('href')).toContain('targetType=communityPost');
    expect(reportLink.getAttribute('href')).toContain(`targetId=${post.postId}`);
    fixture.destroy();
  });

  it('shows an error and retries the authorized detail request', async () => {
    const service = {
      get: vi.fn().mockRejectedValueOnce({ code: 'functions/not-found' }).mockResolvedValue(post),
      postEngagement: vi.fn().mockResolvedValue({
        reactionCount: 0, commentCount: 0, likedByMe: false, commentPreview: [],
      }),
      comments: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: () => 'This community post is unavailable.',
    };
    const fixture = await createPage(service);
    const alert = fixture.nativeElement.querySelector('[role="alert"]');
    const status = fixture.nativeElement.querySelector('[role="status"]');
    expect(alert.textContent)
      .toContain('This community post is unavailable.');

    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.get).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).toContain(post.body);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBe(alert);
    expect(fixture.nativeElement.querySelector('[role="status"]')).toBe(status);
    expect(alert.textContent).toBe('');
    expect(status.textContent).toContain('Post loaded.');
    fixture.destroy();
  });

  it('registers the detail route before the generic community profile route', () => {
    const detailRoute = routes.findIndex((route) => route.path === 'community/posts/:postId');
    const profileRoute = routes.findIndex((route) => route.path === 'community/:username');
    expect(detailRoute).toBeGreaterThanOrEqual(0);
    expect(detailRoute).toBeLessThan(profileRoute);
  });
});
