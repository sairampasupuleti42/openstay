import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { ReplaySubject } from 'rxjs';
import { User } from '@angular/fire/auth';
import { AuthService } from '../../core/auth/auth.service';
import { PublicListingDetails } from '../../core/models/listing.model';
import { HostingRequestService } from '../../core/services/hosting-request.service';
import { ListingService } from '../../core/services/listing.service';
import { PublicListingDetailPageComponent } from './public-listing-detail-page.component';

const publicDetails: PublicListingDetails = {
  listingId: 'public-detail-1',
  title: 'A welcoming stay near the centre',
  description: 'A comfortable place to stay with a welcoming host and shared kitchen.',
  country: 'New Zealand',
  city: 'Wellington',
  region: 'Te Aro',
  accommodationType: 'private_room',
  guestCapacity: 2,
  bedrooms: 1,
  beds: 1,
  bathrooms: 1,
  amenities: ['wifi', 'kitchen'],
  houseRules: ['Quiet hours after ten'],
  host: {
    displayName: 'Openstay Host',
    introduction: 'I enjoy welcoming travellers to Wellington.',
    languages: ['en', 'mi'],
  },
};

describe('PublicListingDetailPageComponent', () => {
  const getPublicListingDetails = vi.fn();
  const watchAcceptedForListing = vi.fn();
  const watchPendingForListing = vi.fn();
  let user$: ReplaySubject<User | null>;
  const getErrorMessage = vi.fn((error: unknown) =>
    error instanceof Error ? error.message : 'Something went wrong.',
  );

  beforeEach(async () => {
    vi.clearAllMocks();
    user$ = new ReplaySubject<User | null>(1);
    user$.next(null);
    watchAcceptedForListing.mockImplementation((_uid, _listingId, next) => {
      next(null);
      return () => {};
    });
    watchPendingForListing.mockImplementation((_uid, _listingId, next) => {
      next(null);
      return () => {};
    });
    getPublicListingDetails.mockResolvedValue(publicDetails);
    getErrorMessage.mockImplementation((error: unknown) =>
      error instanceof Error ? error.message : 'Something went wrong.',
    );
    await TestBed.configureTestingModule({
      imports: [PublicListingDetailPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => 'public-detail-1' } } },
        },
        {
          provide: ListingService,
          useValue: { getPublicListingDetails, getErrorMessage },
        },
        { provide: AuthService, useValue: { user$ } },
        {
          provide: HostingRequestService,
          useValue: {
            watchAcceptedForListing,
            watchPendingForListing,
            errorMessage: getErrorMessage,
          },
        },
      ],
    }).compileComponents();
  });

  it('shows a link to an existing pending request when present for the signed-in traveller', async () => {
    watchPendingForListing.mockImplementation((_uid, _listingId, next) => {
      next('pending-req-1');
      return () => {};
    });
    const fixture = TestBed.createComponent(PublicListingDetailPageComponent);
    user$.next({ uid: 'traveller' } as User);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const pendingLink = fixture.nativeElement.querySelector('a[href="/requests/pending-req-1"]') as HTMLAnchorElement | null;
    expect(pendingLink?.textContent).toContain('View pending request');
  });

  it('shows a retryable error when the pending request lookup fails', async () => {
    watchPendingForListing.mockImplementationOnce((_uid, _listingId, _next, error) => {
      error(new Error('Pending lookup failed'));
      return () => {};
    });
    user$.next({ uid: 'traveller' } as User);
    const fixture = TestBed.createComponent(PublicListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent)
      .toContain('Pending request lookup failed: Pending lookup failed');
    expect(fixture.nativeElement.textContent).not.toContain('Request a stay');

    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(watchPendingForListing).toHaveBeenCalledTimes(2);
  });

  it('updates the action when an accepted stay is found or cancelled, and clears it on sign-out', async () => {
    let update!: (id: string | null) => void;
    const unsubscribe = vi.fn();
    watchAcceptedForListing.mockImplementation((_uid, _listingId, next) => {
      update = next;
      return unsubscribe;
    });
    const fixture = TestBed.createComponent(PublicListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Request a stay');

    user$.next({ uid: 'traveller' } as User);
    fixture.detectChanges();
    expect(watchAcceptedForListing).toHaveBeenCalledWith('traveller', 'public-detail-1', expect.any(Function), expect.any(Function));
    expect(fixture.nativeElement.textContent).toContain('Checking your stays');
    update('accepted-1');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('Request a stay');
    expect(fixture.nativeElement.textContent).toContain('Request another stay');
    expect(fixture.nativeElement.querySelector('a[href="/requests/accepted-1"]')?.textContent).toContain('View accepted stay');

    update(null);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Request a stay');
    update('accepted-1');
    user$.next(null);
    fixture.detectChanges();
    expect(unsubscribe).toHaveBeenCalledOnce();
    expect(fixture.nativeElement.textContent).toContain('Request a stay');
    expect(fixture.nativeElement.textContent).not.toContain('View accepted stay');
  });

  it('shows a retryable error instead of assuming no accepted stay', async () => {
    watchAcceptedForListing.mockImplementationOnce((_uid, _listingId, _next, error) => {
      error(new Error('Lookup failed'));
      return () => {};
    });
    user$.next({ uid: 'traveller' } as User);
    const fixture = TestBed.createComponent(PublicListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent).toContain('Lookup failed');
    expect(fixture.nativeElement.textContent).not.toContain('Request a stay');
    (fixture.nativeElement.querySelector('button') as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Request a stay');
  });

  it('renders only the public listing and approved public host fields', async () => {
    const fixture = TestBed.createComponent(PublicListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(getPublicListingDetails).toHaveBeenCalledWith('public-detail-1');
    expect(fixture.nativeElement.textContent).toContain('A welcoming stay near the centre');
    expect(fixture.nativeElement.textContent).toContain('Wellington, New Zealand');
    expect(fixture.nativeElement.textContent).toContain('Quiet hours after ten');
    expect(fixture.nativeElement.textContent).toContain('Openstay Host');
    expect(fixture.nativeElement.textContent).toContain('Languages: en, mi');
    expect(fixture.nativeElement.textContent).toContain("Listing photos aren't available here yet");
    expect(fixture.nativeElement.querySelector('img')).toBeNull();
    expect(fixture.nativeElement.querySelector('a[href="/requests/new/public-detail-1"]')?.textContent)
      .toContain('Request a stay');
    expect(fixture.nativeElement.textContent).not.toContain('hostUid');
    expect(fixture.nativeElement.textContent).not.toContain('areaDescription');
    expect(fixture.nativeElement.textContent).not.toContain('exactAddress');
    expect(fixture.nativeElement.textContent).not.toContain('privateContact');
  });

  it('shows an unavailable state if a listing is unpublished or removed', async () => {
    getPublicListingDetails.mockResolvedValue(null);
    const fixture = TestBed.createComponent(PublicListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('This stay is no longer available');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });

  it('keeps callable failures visible and allows retry', async () => {
    getPublicListingDetails
      .mockRejectedValueOnce(new Error('Details are temporarily unavailable.'))
      .mockResolvedValueOnce(publicDetails);
    const fixture = TestBed.createComponent(PublicListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent)
      .toContain('Details are temporarily unavailable.');
    const retryButton = fixture.nativeElement.querySelector(
      'button',
    ) as HTMLButtonElement;
    retryButton.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Openstay Host');
    expect(fixture.nativeElement.querySelector('[role="alert"]')).toBeNull();
  });
});
