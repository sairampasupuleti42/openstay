import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { CommunityPostOwnerView } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';
import { CommunityPostsPageComponent } from './community-posts-page.component';

describe('CommunityPostsPageComponent', () => {
  const savedDraft: CommunityPostOwnerView = {
    postId: 'a'.repeat(64),
    body: 'A short travel note.',
    status: 'draft',
    audience: 'private',
    createdAt: '2026-12-03T12:00:00.000Z',
    updatedAt: '2026-12-03T12:00:00.000Z',
    publishedAt: null,
  };

  async function createPage(service: object) {
    await TestBed.configureTestingModule({
      imports: [CommunityPostsPageComponent],
      providers: [
        provideRouter([]),
        { provide: CommunityService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(CommunityPostsPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('keeps content private until explicit audience confirmation and publishes only the saved draft', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'community-operation-key' });
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn().mockResolvedValue(savedDraft),
      publish: vi.fn().mockResolvedValue({
        ...savedDraft,
        status: 'published',
        audience: 'community',
        publishedAt: '2026-12-03T12:01:00.000Z',
      }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = 'A short travel note.';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();

    await fixture.componentInstance.saveDraft();
    fixture.detectChanges();
    expect(service.createDraft).toHaveBeenCalledWith(
      'A short travel note.',
      'community-operation-key',
    );
    expect(fixture.nativeElement.textContent).toContain('Private draft');

    const publishButton = [...fixture.nativeElement.querySelectorAll('button')]
      .find((button: HTMLButtonElement) => button.textContent?.trim() === 'Publish') as HTMLButtonElement;
    expect(publishButton.disabled).toBe(true);
    const confirmation = fixture.nativeElement.querySelector('.publish-confirmation input') as HTMLInputElement;
    confirmation.click();
    fixture.detectChanges();
    expect(publishButton.disabled).toBe(false);
    publishButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.publish).toHaveBeenCalledWith(savedDraft.postId, 'community-operation-key');
    expect(fixture.nativeElement.textContent).toContain('Published to community');
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('eligible signed-in Openstay members');
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('surfaces list and write failures and blocks text exceeding the UTF-8 byte limit', async () => {
    const service = {
      listMine: vi.fn().mockRejectedValue(new Error('Posts unavailable')),
      createDraft: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('Posts unavailable');

    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = '😀'.repeat(513);
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.componentInstance.saveDraft();
    fixture.detectChanges();

    expect(service.createDraft).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('2 KiB limit');
    fixture.destroy();
  });
});
