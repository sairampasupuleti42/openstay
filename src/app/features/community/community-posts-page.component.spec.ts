import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { BehaviorSubject } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { CommunityPostOwnerView } from '../../core/models/community.model';
import { CommunityService } from '../../core/services/community.service';
import { CommunityPostsPageComponent } from './community-posts-page.component';

describe('CommunityPostsPageComponent', () => {
  let user$: BehaviorSubject<{ uid: string } | null>;
  beforeEach(() => {
    sessionStorage.clear();
    user$ = new BehaviorSubject<{ uid: string } | null>({ uid: 'member-one' });
  });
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
        { provide: AuthService, useValue: { user$ } },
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
      listMine: vi.fn().mockRejectedValueOnce(new Error('Posts unavailable'))
        .mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    expect(fixture.nativeElement.querySelector('.posts [role="alert"]').textContent)
      .toContain('Posts unavailable');
    (fixture.nativeElement.querySelector('.posts button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(service.listMine).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.textContent).toContain('You have no posts yet');

    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = '😀'.repeat(513);
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    await fixture.componentInstance.saveDraft();
    fixture.detectChanges();

    expect(service.createDraft).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('2 KiB limit');
    expect(textarea.getAttribute('aria-invalid')).toBe('true');
    expect(textarea.getAttribute('aria-describedby')).toContain('post-body-error');
    textarea.value = '   ';
    textarea.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveDraft();
    expect(service.createDraft).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('accurately reports the audience after saving an edit to a published post', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'community-operation-key' });
    const published = {
      ...savedDraft, status: 'published' as const, audience: 'community' as const,
      publishedAt: '2026-12-03T12:01:00.000Z',
    };
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [published], hasMore: false, nextCursor: null }),
      updateDraft: vi.fn().mockResolvedValue({ ...published, body: 'Updated text' }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.componentInstance.edit(published);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = 'Updated text';
    textarea.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveDraft();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('remains visible to eligible signed-in Openstay members');
    expect(fixture.nativeElement.textContent).not.toContain('Your private draft was saved.');
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('retries a failed continuation without losing the loaded posts', async () => {
    const service = {
      listMine: vi.fn()
        .mockResolvedValueOnce({ items: [savedDraft], hasMore: true, nextCursor: savedDraft.postId })
        .mockRejectedValueOnce(new Error('Page unavailable'))
        .mockResolvedValueOnce({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    await fixture.componentInstance.loadPosts(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain(savedDraft.body);
    (fixture.nativeElement.querySelector('.posts button') as HTMLButtonElement).click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.listMine).toHaveBeenLastCalledWith(savedDraft.postId);
    expect(fixture.nativeElement.textContent).toContain(savedDraft.body);
    expect(fixture.nativeElement.textContent).not.toContain('Page unavailable');
    fixture.destroy();
  });

  it('accepts the exact UTF-8 byte limit after trimming whitespace', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'community-operation-key' });
    const body = '😀'.repeat(512);
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn().mockResolvedValue({ ...savedDraft, body }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = ` ${body} `;
    textarea.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveDraft();

    expect(service.createDraft).toHaveBeenCalledWith(body, 'community-operation-key');
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('retries an uncertain draft creation with the same body and key', async () => {
    const randomUUID = vi.fn().mockReturnValueOnce('first-operation-key')
      .mockReturnValueOnce('second-operation-key');
    vi.stubGlobal('crypto', { randomUUID });
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn().mockRejectedValueOnce(new Error('Response lost')).mockResolvedValue(savedDraft),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = savedDraft.body;
    textarea.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveDraft();
    fixture.detectChanges();

    expect(textarea.disabled).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('may already have been saved');
    await fixture.componentInstance.saveDraft();
    fixture.detectChanges();

    expect(service.createDraft).toHaveBeenNthCalledWith(1, savedDraft.body, 'first-operation-key');
    expect(service.createDraft).toHaveBeenNthCalledWith(2, savedDraft.body, 'first-operation-key');
    expect(randomUUID).toHaveBeenCalledTimes(1);
    expect(textarea.disabled).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Your private draft was saved.');
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('requires confirmation before abandoning an uncertain draft save', async () => {
    const randomUUID = vi.fn().mockReturnValueOnce('first-operation-key')
      .mockReturnValueOnce('second-operation-key');
    vi.stubGlobal('crypto', { randomUUID });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn().mockRejectedValueOnce(new Error('Response lost')).mockResolvedValue(savedDraft),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = savedDraft.body;
    textarea.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveDraft();
    fixture.componentInstance.discardPendingCreate();
    expect(fixture.componentInstance.pendingCreate()).not.toBeNull();
    fixture.componentInstance.discardPendingCreate();
    expect(fixture.componentInstance.pendingCreate()).toBeNull();
    await fixture.componentInstance.saveDraft();

    expect(service.createDraft).toHaveBeenLastCalledWith(savedDraft.body, 'second-operation-key');
    expect(confirm).toHaveBeenCalledTimes(2);
    confirm.mockRestore();
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('recovers the same request after navigation or reload and clears it after success', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'persisted-operation-key' });
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn().mockRejectedValueOnce(new Error('Response lost')).mockResolvedValue(savedDraft),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = savedDraft.body;
    textarea.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveDraft();
    fixture.destroy();

    const restored = TestBed.createComponent(CommunityPostsPageComponent);
    restored.detectChanges();
    await restored.whenStable();
    restored.detectChanges();
    expect(restored.componentInstance.pendingCreate()?.body).toBe(savedDraft.body);
    await restored.componentInstance.saveDraft();
    expect(service.createDraft).toHaveBeenLastCalledWith(savedDraft.body, 'persisted-operation-key');
    expect(sessionStorage.getItem('openstay.community.pending-create.member-one')).toBeNull();
    restored.destroy();
    vi.unstubAllGlobals();
  });

  it('does not expose a pending draft after switching accounts', async () => {
    sessionStorage.setItem('openstay.community.pending-create.member-one', JSON.stringify({
      body: 'Private draft', key: 'persisted-operation-key',
    }));
    const fixture = await createPage({
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    });
    expect(fixture.componentInstance.body.value).toBe('Private draft');
    user$.next({ uid: 'member-two' });
    fixture.detectChanges();
    expect(fixture.componentInstance.body.value).toBe('');
    expect(fixture.componentInstance.pendingCreate()).toBeNull();
    fixture.destroy();
  });

  it('does not send a draft when recovery storage cannot be written', async () => {
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const failWrite = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('Storage unavailable');
    });
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = savedDraft.body;
    textarea.dispatchEvent(new Event('input'));
    await fixture.componentInstance.saveDraft();
    fixture.detectChanges();
    expect(service.createDraft).not.toHaveBeenCalled();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('not sent');
    failWrite.mockRestore();
    fixture.destroy();
  });

  it('does not display an earlier member’s pending response after an account switch', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'persisted-operation-key' });
    let resolveCreate!: (post: CommunityPostOwnerView) => void;
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn().mockReturnValue(new Promise<CommunityPostOwnerView>((resolve) => {
        resolveCreate = resolve;
      })),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = savedDraft.body;
    textarea.dispatchEvent(new Event('input'));
    const pending = fixture.componentInstance.saveDraft();
    expect(sessionStorage.getItem('openstay.community.pending-create.member-one')).not.toBeNull();
    user$.next({ uid: 'member-two' });
    resolveCreate(savedDraft);
    await pending;
    fixture.detectChanges();

    expect(fixture.componentInstance.posts()).toEqual([]);
    expect(fixture.componentInstance.body.value).toBe('');
    expect(sessionStorage.getItem('openstay.community.pending-create.member-one')).not.toBeNull();
    fixture.destroy();
    vi.unstubAllGlobals();
  });

  it('keeps recovery state when an in-flight save resolves after navigation', async () => {
    vi.stubGlobal('crypto', { randomUUID: () => 'persisted-operation-key' });
    let resolveCreate!: (post: CommunityPostOwnerView) => void;
    const service = {
      listMine: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      createDraft: vi.fn().mockReturnValue(new Promise<CommunityPostOwnerView>((resolve) => {
        resolveCreate = resolve;
      })),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    const textarea = fixture.nativeElement.querySelector('#post-body') as HTMLTextAreaElement;
    textarea.value = savedDraft.body;
    textarea.dispatchEvent(new Event('input'));
    const pending = fixture.componentInstance.saveDraft();
    fixture.destroy();
    resolveCreate(savedDraft);
    await pending;
    expect(sessionStorage.getItem('openstay.community.pending-create.member-one')).not.toBeNull();
    vi.unstubAllGlobals();
  });
});
