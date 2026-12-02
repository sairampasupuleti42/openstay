import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { MemberDiscoveryPageComponent } from './member-discovery-page.component';

describe('MemberDiscoveryPageComponent', () => {
  const visibility = {
    photoURL: true,
    bio: true,
    city: true,
    country: true,
    roles: true,
    languages: true,
    interests: true,
  };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (reason: Error) => void;
    const promise = new Promise<T>((resolvePromise, rejectPromise) => {
      resolve = resolvePromise;
      reject = rejectPromise;
    });
    return { promise, resolve, reject };
  }

  async function createPage(service: object) {
    await TestBed.configureTestingModule({
      imports: [MemberDiscoveryPageComponent],
      providers: [provideRouter([]), { provide: TrustSafetyService, useValue: service }],
    }).compileComponents();
    return TestBed.createComponent(MemberDiscoveryPageComponent);
  }

  function aboutCheckbox(element: HTMLElement): HTMLInputElement {
    const label = [...element.querySelectorAll('label')]
      .find((item) => item.textContent?.includes('About me'))!;
    return label.querySelector('input')!;
  }

  it('shows only the loading state until the server confirms enabled consent', async () => {
    const pending = deferred<{ enabled: boolean; visibility: typeof visibility }>();
    const service = {
      getDiscoveryConsent: vi.fn().mockReturnValue(pending.promise),
      searchMembers: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('Loading your privacy setting');
    expect(fixture.nativeElement.textContent).not.toContain('Your profile is not discoverable');
    expect(fixture.nativeElement.textContent).not.toContain('Opt in to discovery');
    expect(service.searchMembers).not.toHaveBeenCalled();

    pending.resolve({ enabled: true, visibility });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Your profile is discoverable');
    expect(fixture.nativeElement.textContent).toContain('Turn discovery off');
    expect(service.searchMembers).toHaveBeenCalledOnce();
    fixture.destroy();
  });

  it('ignores a stale consent response after a newer refresh completes', async () => {
    const stale = deferred<{ enabled: boolean; visibility: typeof visibility }>();
    const service = {
      getDiscoveryConsent: vi.fn()
        .mockReturnValueOnce(stale.promise)
        .mockResolvedValueOnce({ enabled: true, visibility }),
      searchMembers: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    const newerLoad = fixture.componentInstance.loadConsent();
    await newerLoad;
    fixture.detectChanges();
    expect(fixture.componentInstance.consent()).toBe(true);

    stale.resolve({ enabled: false, visibility });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.consent()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Your profile is discoverable');
    expect(fixture.nativeElement.textContent).toContain('Turn discovery off');
    expect(fixture.nativeElement.textContent).not.toContain('Opt in to discovery');
    fixture.destroy();
  });

  it('does not start a directory search when consent resolves after the page is destroyed', async () => {
    const pending = deferred<{ enabled: boolean; visibility: typeof visibility }>();
    const service = {
      getDiscoveryConsent: vi.fn().mockReturnValue(pending.promise),
      searchMembers: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    fixture.destroy();

    pending.resolve({ enabled: true, visibility });
    await pending.promise;
    await Promise.resolve();

    expect(service.searchMembers).not.toHaveBeenCalled();
  });

  it('keeps failed consent loads unknown and retries until the server confirms the state', async () => {
    const retry = deferred<{ enabled: boolean; visibility: typeof visibility }>();
    const service = {
      getDiscoveryConsent: vi.fn()
        .mockRejectedValueOnce(new Error('initial failure'))
        .mockRejectedValueOnce(new Error('retry failure'))
        .mockReturnValueOnce(retry.promise),
      searchMembers: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      setDiscoveryConsent: vi.fn(),
      setDiscoveryVisibility: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const expectUnknown = (error: string) => {
      expect(fixture.componentInstance.consent()).toBeNull();
      expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain(error);
      expect(fixture.nativeElement.textContent).toContain('Unable to load your privacy setting');
      expect(fixture.nativeElement.textContent).not.toContain('Your profile is not discoverable');
      expect(fixture.nativeElement.textContent).not.toContain('Your profile is discoverable');
      expect(fixture.nativeElement.textContent).not.toContain('Opt in to discovery');
      expect(fixture.nativeElement.textContent).not.toContain('Turn discovery off');
      expect(fixture.nativeElement.querySelector('.visibility-settings')).toBeNull();
      expect(service.searchMembers).not.toHaveBeenCalled();
      expect(service.setDiscoveryConsent).not.toHaveBeenCalled();
    };
    expectUnknown('initial failure');
    const retryButton = () => [...fixture.nativeElement.querySelectorAll('button')]
      .find((button: HTMLButtonElement) => button.textContent?.includes('Retry loading privacy setting'))!;
    retryButton().click();
    await fixture.whenStable();
    fixture.detectChanges();
    expectUnknown('retry failure');

    retryButton().click();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('Loading your privacy setting');
    retry.resolve({ enabled: true, visibility });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Your profile is discoverable');
    expect(fixture.nativeElement.textContent).toContain('Turn discovery off');
    expect(service.searchMembers).toHaveBeenCalledOnce();
    fixture.destroy();
  });

  it('reconciles an ambiguous consent write before showing consent actions', async () => {
    const service = {
      getDiscoveryConsent: vi.fn()
        .mockResolvedValueOnce({ enabled: false, visibility })
        .mockResolvedValueOnce({ enabled: true, visibility }),
      setDiscoveryConsent: vi.fn().mockRejectedValue(new Error('response lost')),
      searchMembers: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    await fixture.componentInstance.updateConsent(true);
    fixture.detectChanges();

    expect(service.getDiscoveryConsent).toHaveBeenCalledTimes(2);
    expect(service.searchMembers).toHaveBeenCalledOnce();
    expect(fixture.componentInstance.consent()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Your profile is discoverable');
    expect(fixture.nativeElement.textContent).toContain('Turn discovery off');
    expect(fixture.nativeElement.textContent).not.toContain('Opt in to discovery');
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('response lost');
    expect(fixture.nativeElement.textContent).toContain('refreshed from the server');
    fixture.destroy();
  });

  it('hides discovery data after an ambiguous opt-out is confirmed by the server', async () => {
    const service = {
      getDiscoveryConsent: vi.fn()
        .mockResolvedValueOnce({ enabled: true, visibility })
        .mockResolvedValueOnce({ enabled: false, visibility }),
      setDiscoveryConsent: vi.fn().mockRejectedValue(new Error('response lost')),
      searchMembers: vi.fn().mockResolvedValue({
        items: [{ uid: 'member', displayName: 'Member', username: 'member_name' }],
        hasMore: false,
        nextCursor: null,
      }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    await service.searchMembers.mock.results[0].value;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Member');

    await fixture.componentInstance.updateConsent(false);
    fixture.detectChanges();

    expect(fixture.componentInstance.consent()).toBe(false);
    expect(fixture.nativeElement.textContent).toContain('Your profile is not discoverable');
    expect(fixture.nativeElement.textContent).toContain('Opt in to discovery');
    expect(fixture.nativeElement.textContent).not.toContain('Turn discovery off');
    expect(fixture.nativeElement.querySelector('.member-link')).toBeNull();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('response lost');
    fixture.destroy();
  });

  it('keeps consent unknown and offers retry if an ambiguous write cannot be reconciled', async () => {
    const service = {
      getDiscoveryConsent: vi.fn()
        .mockResolvedValueOnce({ enabled: false, visibility })
        .mockRejectedValueOnce(new Error('refresh failed'))
        .mockResolvedValueOnce({ enabled: true, visibility }),
      setDiscoveryConsent: vi.fn().mockRejectedValue(new Error('response lost')),
      searchMembers: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    await fixture.componentInstance.updateConsent(true);
    fixture.detectChanges();
    expect(fixture.componentInstance.consent()).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Your profile is not discoverable');
    expect(fixture.nativeElement.textContent).not.toContain('Opt in to discovery');
    expect(fixture.nativeElement.textContent).not.toContain('Turn discovery off');
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('current setting could not be confirmed');
    expect(service.searchMembers).not.toHaveBeenCalled();

    const retry = [...fixture.nativeElement.querySelectorAll('button')]
      .find((button: HTMLButtonElement) => button.textContent?.includes('Retry loading privacy setting'))!;
    retry.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.componentInstance.consent()).toBe(true);
    expect(fixture.nativeElement.textContent).toContain('Turn discovery off');
    fixture.destroy();
  });

  it('keeps discovery private by default and does not search until consent is enabled', async () => {
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: false, visibility }),
      searchMembers: vi.fn(),
      setDiscoveryConsent: vi.fn(),
      setDiscoveryVisibility: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    await TestBed.configureTestingModule({
      imports: [MemberDiscoveryPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MemberDiscoveryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Your profile is not discoverable');
    expect(fixture.nativeElement.textContent).toContain('Opt in to discovery');
    expect(service.searchMembers).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it('updates allowlisted field visibility through the callable when discovery is off', async () => {
    const updatedVisibility = { ...visibility, bio: false };
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: false, visibility }),
      searchMembers: vi.fn(),
      setDiscoveryConsent: vi.fn(),
      setDiscoveryVisibility: vi.fn().mockResolvedValue({ visibility: updatedVisibility }),
      errorMessage: (error: unknown) => String(error),
    };
    await TestBed.configureTestingModule({
      imports: [MemberDiscoveryPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MemberDiscoveryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const aboutLabel = [...fixture.nativeElement.querySelectorAll('label')]
      .find((label: HTMLLabelElement) => label.textContent?.includes('About me'))!;
    const checkbox = aboutLabel.querySelector('input') as HTMLInputElement;
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(service.setDiscoveryVisibility).toHaveBeenCalledWith('bio', false);
    expect(fixture.nativeElement.textContent).toContain('Your profile visibility settings have been updated.');
    expect(service.searchMembers).not.toHaveBeenCalled();
    fixture.destroy();
  });

  it.each([true, false])(
    'keeps confirmed visibility when an update to %s fails, then accepts a later success',
    async (nextVisible) => {
      const initialVisibility = { ...visibility, bio: !nextVisible };
      const pending = deferred<{ visibility: typeof visibility }>();
      const saved = { ...visibility, bio: nextVisible };
      const service = {
        getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: false, visibility: initialVisibility }),
        setDiscoveryVisibility: vi.fn()
          .mockReturnValueOnce(pending.promise)
          .mockResolvedValueOnce({ visibility: saved }),
        errorMessage: (error: unknown) => String(error),
      };
      const fixture = await createPage(service);
      fixture.detectChanges();
      await fixture.whenStable();
      fixture.detectChanges();
      const checkbox = aboutCheckbox(fixture.nativeElement);
      expect(checkbox.checked).toBe(!nextVisible);
      checkbox.checked = nextVisible;
      checkbox.dispatchEvent(new Event('change'));
      fixture.detectChanges();
      expect(checkbox.checked).toBe(!nextVisible);
      expect(checkbox.disabled).toBe(true);
      expect(service.setDiscoveryVisibility).toHaveBeenCalledWith('bio', nextVisible);
      expect(fixture.nativeElement.textContent).not.toContain('Your profile visibility settings have been updated');

      pending.reject(new Error('save failed'));
      await fixture.whenStable();
      await vi.waitFor(() => expect(fixture.componentInstance.savingVisibility()).toBe(false));
      fixture.detectChanges();
      expect(checkbox.checked).toBe(!nextVisible);
      expect(checkbox.disabled).toBe(false);
      expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('save failed');
      expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
        .toContain('latest saved settings were reloaded');
      expect(fixture.nativeElement.textContent).not.toContain('Your profile visibility settings have been updated');

      checkbox.checked = nextVisible;
      checkbox.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      expect(checkbox.checked).toBe(nextVisible);
      expect(fixture.componentInstance.visibility().bio).toBe(nextVisible);
      expect(fixture.nativeElement.textContent).toContain('Your profile visibility settings have been updated');
      expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
      expect(service.setDiscoveryVisibility).toHaveBeenCalledTimes(2);
      fixture.destroy();
    },
  );

  it('ignores overlapping visibility changes until the first server response', async () => {
    const pending = deferred<{ visibility: typeof visibility }>();
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: false, visibility }),
      setDiscoveryVisibility: vi.fn().mockReturnValue(pending.promise),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const checkbox = aboutCheckbox(fixture.nativeElement);
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    fixture.detectChanges();
    const city = [...fixture.nativeElement.querySelectorAll('label')]
      .find((item: HTMLLabelElement) => item.textContent?.includes('City'))!
      .querySelector('input') as HTMLInputElement;
    expect(city.disabled).toBe(true);
    city.checked = false;
    city.dispatchEvent(new Event('change'));
    expect(city.checked).toBe(true);
    expect(service.setDiscoveryVisibility).toHaveBeenCalledOnce();
    pending.resolve({ visibility: { ...visibility, bio: false } });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(checkbox.checked).toBe(false);
    expect(city.checked).toBe(true);
    expect(city.disabled).toBe(false);
    fixture.destroy();
  });

  it('prevents visibility updates from overlapping an in-flight consent update', async () => {
    const pending = deferred<{ enabled: boolean }>();
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: false, visibility }),
      setDiscoveryConsent: vi.fn().mockReturnValue(pending.promise),
      setDiscoveryVisibility: vi.fn(),
      searchMembers: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const update = fixture.componentInstance.updateConsent(true);
    fixture.detectChanges();
    expect(aboutCheckbox(fixture.nativeElement).disabled).toBe(true);
    await fixture.componentInstance.updateVisibility('bio', false);
    expect(service.setDiscoveryVisibility).not.toHaveBeenCalled();

    pending.resolve({ enabled: true });
    await update;
    expect(fixture.componentInstance.consent()).toBe(true);
    fixture.destroy();
  });

  it('reconciles an ambiguous visibility write and preserves its warning until a read confirms state', async () => {
    const persistedVisibility = { ...visibility, bio: false };
    const service = {
      getDiscoveryConsent: vi.fn()
        .mockResolvedValueOnce({ enabled: false, visibility })
        .mockResolvedValueOnce({ enabled: false, visibility: persistedVisibility }),
      setDiscoveryVisibility: vi.fn().mockRejectedValue(new Error('response lost')),
      searchMembers: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const checkbox = aboutCheckbox(fixture.nativeElement);
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.componentInstance.visibility().bio).toBe(false);
    expect(checkbox.checked).toBe(false);
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('latest saved settings were reloaded');
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('Current saved visibility settings have been refreshed');
    fixture.destroy();
  });

  it('keeps visibility disabled and the ambiguous-write warning until settings can be reloaded', async () => {
    const persistedVisibility = { ...visibility, bio: false };
    const service = {
      getDiscoveryConsent: vi.fn()
        .mockResolvedValueOnce({ enabled: false, visibility })
        .mockRejectedValueOnce(new Error('refresh failed'))
        .mockRejectedValueOnce(new Error('retry failed'))
        .mockResolvedValueOnce({ enabled: false, visibility: persistedVisibility }),
      setDiscoveryVisibility: vi.fn().mockRejectedValue(new Error('response lost')),
      searchMembers: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const checkbox = aboutCheckbox(fixture.nativeElement);
    checkbox.checked = false;
    checkbox.dispatchEvent(new Event('change'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(checkbox.checked).toBe(true);
    expect(checkbox.disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('current settings could not be confirmed');

    await fixture.componentInstance.search();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('current settings could not be confirmed');
    expect(service.setDiscoveryVisibility).toHaveBeenCalledOnce();

    const reload = [...fixture.nativeElement.querySelectorAll('button')]
      .find((button: HTMLButtonElement) => button.textContent?.includes('Reload saved visibility settings'))!;
    reload.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(checkbox.checked).toBe(true);
    expect(checkbox.disabled).toBe(true);
    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('retry failed');

    reload.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(checkbox.checked).toBe(false);
    expect(checkbox.disabled).toBe(false);
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
    fixture.destroy();
  });

  it('ignores stale directory responses after visibility refreshes the results', async () => {
    const staleResults = deferred<{
      items: { uid: string; displayName: string; username: string }[];
      hasMore: boolean;
      nextCursor: null;
    }>();
    const currentMember = { uid: 'fresh', displayName: 'Fresh', username: 'fresh_member' };
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: true, visibility }),
      searchMembers: vi.fn()
        .mockResolvedValueOnce({ items: [], hasMore: false, nextCursor: null })
        .mockReturnValueOnce(staleResults.promise)
        .mockResolvedValueOnce({ items: [currentMember], hasMore: false, nextCursor: null }),
      setDiscoveryVisibility: vi.fn().mockResolvedValue({
        visibility: { ...visibility, bio: false },
      }),
      errorMessage: (error: unknown) => String(error),
    };
    const fixture = await createPage(service);
    fixture.detectChanges();
    await fixture.whenStable();
    await service.searchMembers.mock.results[0].value;
    fixture.detectChanges();

    const staleSearch = fixture.componentInstance.search();
    expect(service.searchMembers).toHaveBeenCalledTimes(2);
    await fixture.componentInstance.updateVisibility('bio', false);
    await service.searchMembers.mock.results[2].value;
    fixture.detectChanges();
    staleResults.resolve({
      items: [{ uid: 'stale', displayName: 'Stale', username: 'stale_member' }],
      hasMore: false,
      nextCursor: null,
    });
    await staleSearch;
    fixture.detectChanges();

    expect(fixture.componentInstance.members()).toEqual([currentMember]);
    expect(fixture.nativeElement.textContent).toContain('Fresh');
    expect(fixture.nativeElement.textContent).not.toContain('Stale');
    fixture.destroy();
  });

  it('links discoverable directory entries to their member profile route', async () => {
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: true, visibility }),
      searchMembers: vi.fn().mockResolvedValue({
        items: [{
          uid: 'member-id',
          displayName: 'A Member',
          username: 'member_name',
          roles: ['traveller'],
        }],
        hasMore: false,
        nextCursor: null,
      }),
      setDiscoveryConsent: vi.fn(),
      setDiscoveryVisibility: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    await TestBed.configureTestingModule({
      imports: [MemberDiscoveryPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MemberDiscoveryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await service.searchMembers.mock.results[0].value;
    fixture.detectChanges();

    const profileLink = fixture.nativeElement.querySelector('.member-link') as HTMLAnchorElement;
    expect(profileLink.getAttribute('href')).toBe('/community/member_name');
    expect(profileLink.getAttribute('aria-label')).toBe("View A Member's member profile");
    fixture.destroy();
  });

  it('announces service errors accessibly', async () => {
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: true, visibility }),
      searchMembers: vi.fn().mockRejectedValue(new Error('search failed')),
      setDiscoveryConsent: vi.fn(),
      setDiscoveryVisibility: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    await TestBed.configureTestingModule({
      imports: [MemberDiscoveryPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MemberDiscoveryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await service.searchMembers.mock.results[0].value.catch(() => undefined);
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('search failed');
    fixture.destroy();
  });

  it('announces empty search results', async () => {
    const service = {
      getDiscoveryConsent: vi.fn().mockResolvedValue({ enabled: true, visibility }),
      searchMembers: vi.fn().mockResolvedValue({ items: [], hasMore: false, nextCursor: null }),
      setDiscoveryConsent: vi.fn(),
      setDiscoveryVisibility: vi.fn(),
      errorMessage: (error: unknown) => String(error),
    };
    await TestBed.configureTestingModule({
      imports: [MemberDiscoveryPageComponent],
      providers: [
        provideRouter([]),
        { provide: TrustSafetyService, useValue: service },
      ],
    }).compileComponents();
    const fixture = TestBed.createComponent(MemberDiscoveryPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    await service.searchMembers.mock.results[0].value;
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('No discoverable members match');
    fixture.destroy();
  });
});
