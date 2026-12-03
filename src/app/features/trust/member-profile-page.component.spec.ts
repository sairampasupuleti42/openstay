import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { BehaviorSubject } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { TrustSafetyService } from '../../core/services/trust-safety.service';
import { MemberProfilePageComponent } from './member-profile-page.component';

describe('MemberProfilePageComponent', () => {
  const profileResponse = {
    profile: {
      displayName: 'A Member',
      username: 'member_name',
      city: 'Pune',
      roles: ['traveller'],
    },
    credibility: {
      reviewCount: 2,
      averageRating: 4.5,
    },
  };

  async function createPage(
    getMemberProfile: ReturnType<typeof vi.fn>,
    paramMap = new BehaviorSubject(convertToParamMap({ username: 'member_name' })),
  ) {
    await TestBed.configureTestingModule({
      imports: [MemberProfilePageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { paramMap },
        },
        {
          provide: TrustSafetyService,
          useValue: {
            getMemberProfile,
            errorMessage: (error: unknown) => String(error),
          },
        },
      ],
    }).compileComponents();
    return TestBed.createComponent(MemberProfilePageComponent);
  }

  it('loads the discoverable profile and explains completed-stay rating limits', async () => {
    const getMemberProfile = vi.fn().mockResolvedValue(profileResponse);
    const fixture = await createPage(getMemberProfile);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getMemberProfile).toHaveBeenCalledWith('member_name');
    expect(fixture.nativeElement.textContent).toContain('A Member');
    expect(fixture.nativeElement.textContent).toContain('4.5 / 5');
    expect(fixture.nativeElement.textContent).toContain('2 completed-stay reviews');
    expect(fixture.nativeElement.textContent).toContain('mutually confirmed completed stays');
    expect(fixture.nativeElement.textContent).toContain('not identity verification');
    expect(fixture.nativeElement.textContent).toContain('a safety guarantee');
    expect(fixture.nativeElement.querySelector('h1')).toBe(document.activeElement);
    expect(fixture.nativeElement.querySelector('.back-link').getAttribute('href')).toBe('/community');
    fixture.destroy();
  });

  it('reloads when the route username changes and ignores the earlier response', async () => {
    let resolveFirst!: (value: typeof profileResponse) => void;
    let resolveSecond!: (value: typeof profileResponse) => void;
    const first = new Promise<typeof profileResponse>((resolve) => {
      resolveFirst = resolve;
    });
    const second = new Promise<typeof profileResponse>((resolve) => {
      resolveSecond = resolve;
    });
    const getMemberProfile = vi.fn()
      .mockReturnValueOnce(first)
      .mockReturnValueOnce(second);
    const paramMap = new BehaviorSubject(convertToParamMap({ username: 'member_name' }));
    const fixture = await createPage(getMemberProfile, paramMap);
    fixture.detectChanges();
    paramMap.next(convertToParamMap({ username: 'member_name' }));
    expect(getMemberProfile).toHaveBeenCalledOnce();

    paramMap.next(convertToParamMap({ username: 'another_member' }));
    expect(getMemberProfile).toHaveBeenNthCalledWith(2, 'another_member');
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('Loading member profile');

    resolveSecond({
      ...profileResponse,
      profile: {
        ...profileResponse.profile,
        displayName: 'Another Member',
        username: 'another_member',
      },
    });
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Another Member');

    resolveFirst(profileResponse);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Another Member');
    expect(fixture.nativeElement.textContent).not.toContain('A Member');
    fixture.destroy();
  });

  it('does not apply an in-flight profile response after the page is destroyed', async () => {
    let resolveProfile!: (value: typeof profileResponse) => void;
    const pending = new Promise<typeof profileResponse>((resolve) => {
      resolveProfile = resolve;
    });
    const getMemberProfile = vi.fn().mockReturnValue(pending);
    const fixture = await createPage(getMemberProfile);
    fixture.detectChanges();
    fixture.destroy();

    resolveProfile(profileResponse);
    await pending;
    await Promise.resolve();

    expect(fixture.componentInstance.response()).toBeNull();
    expect(fixture.componentInstance.loading()).toBe(true);
  });

  it('revalidates an open profile after focus, with a cooldown to avoid duplicate lookups', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const getMemberProfile = vi.fn()
      .mockResolvedValueOnce(profileResponse)
      .mockResolvedValueOnce(null);
    const fixture = await createPage(getMemberProfile);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('A Member');
    const backLink = fixture.nativeElement.querySelector('.back-link') as HTMLAnchorElement;
    backLink.focus();

    now.mockReturnValue(1_000 + 5 * 60 * 1000);
    window.dispatchEvent(new Event('focus'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getMemberProfile).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('unavailable or is no longer discoverable');
    expect(document.activeElement).toBe(backLink);
    window.dispatchEvent(new Event('focus'));
    expect(getMemberProfile).toHaveBeenCalledTimes(2);

    fixture.destroy();
    now.mockRestore();
  });

  it('revalidates when a hidden tab becomes visible, but not while it remains hidden', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(1_000);
    const visibilityState = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const getMemberProfile = vi.fn()
      .mockResolvedValueOnce(profileResponse)
      .mockResolvedValueOnce(null);
    const fixture = await createPage(getMemberProfile);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    now.mockReturnValue(1_000 + 5 * 60 * 1000);
    document.dispatchEvent(new Event('visibilitychange'));
    expect(getMemberProfile).toHaveBeenCalledOnce();

    visibilityState.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getMemberProfile).toHaveBeenCalledTimes(2);
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('unavailable or is no longer discoverable');

    fixture.destroy();
    visibilityState.mockRestore();
    now.mockRestore();
  });

  it('announces loading and unavailable states without exposing lookup details', async () => {
    let resolveProfile!: (value: null) => void;
    const pending = new Promise<null>((resolve) => {
      resolveProfile = resolve;
    });
    const getMemberProfile = vi.fn().mockReturnValue(pending);
    const fixture = await createPage(getMemberProfile);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('Loading member profile');
    resolveProfile(null);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="status"]').textContent)
      .toContain('unavailable or is no longer discoverable');
    fixture.destroy();
  });

  it('announces backend errors separately from an unavailable profile', async () => {
    const getMemberProfile = vi.fn().mockRejectedValue(new Error('service unavailable'));
    const fixture = await createPage(getMemberProfile);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]').textContent)
      .toContain('service unavailable');
    expect(fixture.nativeElement.textContent).not.toContain('no longer discoverable');
    fixture.destroy();
  });

  it('shows an explicit empty credibility state without implying verification', async () => {
    const getMemberProfile = vi.fn().mockResolvedValue({
      profile: { displayName: 'New Member', username: 'new_member' },
      credibility: { reviewCount: 0, averageRating: null },
    });
    const fixture = await createPage(getMemberProfile);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No completed-stay ratings yet');
    expect(fixture.nativeElement.textContent).toContain('not identity verification');
    fixture.destroy();
  });
});
