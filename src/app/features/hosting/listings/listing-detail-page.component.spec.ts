import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, provideRouter } from '@angular/router';
import { Timestamp } from 'firebase/firestore';
import { vi } from 'vitest';
import { Listing } from '../../../core/models/listing.model';
import { ListingService } from '../../../core/services/listing.service';
import { ListingDetailPageComponent } from './listing-detail-page.component';

describe('ListingDetailPageComponent', () => {
  const getOwnListing = vi.fn();
  const publishListing = vi.fn();
  const pauseListing = vi.fn();
  const resumeListing = vi.fn();
  const archiveListing = vi.fn();
  const getErrorMessage = vi.fn((error: unknown) =>
    error instanceof Error ? error.message : 'Something went wrong.',
  );

  const makeListing = (status: Listing['status']): Listing => {
    const timestamp = Timestamp.fromMillis(1_000);
    return {
      listingId: 'listing-1',
      hostUid: 'host-uid',
      title: 'A welcoming stay near the centre',
      description: 'A comfortable place to stay with a welcoming host and shared kitchen.',
      accommodationType: 'private_room',
      country: 'New Zealand',
      city: 'Wellington',
      guestCapacity: 2,
      bedrooms: 1,
      beds: 1,
      bathrooms: 1,
      amenities: ['wifi'],
      houseRules: ['Quiet hours after ten'],
      status,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
  };

  beforeEach(async () => {
    vi.clearAllMocks();
    getOwnListing.mockResolvedValue(null);
    publishListing.mockResolvedValue(undefined);
    pauseListing.mockResolvedValue(undefined);
    resumeListing.mockResolvedValue(undefined);
    archiveListing.mockResolvedValue(undefined);
    getErrorMessage.mockImplementation((error: unknown) =>
      error instanceof Error ? error.message : 'Something went wrong.',
    );
    await TestBed.configureTestingModule({
      imports: [ListingDetailPageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ActivatedRoute,
          useValue: { snapshot: { paramMap: { get: () => 'listing-1' } } },
        },
        {
          provide: ListingService,
          useValue: {
            getOwnListing,
            publishListing,
            pauseListing,
            resumeListing,
            archiveListing,
            getErrorMessage,
          },
        },
      ],
    }).compileComponents();
  });

  it('previews the host listing details and lifecycle status', async () => {
    getOwnListing.mockResolvedValue(makeListing('published'));
    const fixture = TestBed.createComponent(ListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Host preview');
    expect(fixture.nativeElement.textContent).toContain('Published');
    expect(fixture.nativeElement.textContent).toContain('Wellington, New Zealand');
    expect(fixture.nativeElement.textContent).toContain('Quiet hours after ten');
    expect(fixture.nativeElement.querySelector('a[href="/listings/listing-1"]')?.textContent)
      .toContain('View public stay');
  });

  it('requires public review confirmation before publishing a draft and reloads authoritative state', async () => {
    getOwnListing
      .mockResolvedValueOnce(makeListing('draft'))
      .mockResolvedValueOnce(makeListing('published'));
    const fixture = TestBed.createComponent(ListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    const component = fixture.componentInstance;
    await component.performAction('publish');
    expect(publishListing).not.toHaveBeenCalled();
    expect(component.actionError()).toContain('Review the public listing text');

    component.requestPublicationReview('publish');
    await component.confirmPublicationReview('publish');
    fixture.detectChanges();

    expect(publishListing).toHaveBeenCalledWith('listing-1', expect.any(String), true);
    expect(component.listing()?.status).toBe('published');
    expect(component.successMessage()).toBe('Listing published.');
  });

  it('pauses, resumes after review, archives, and recovers from stale-listing-request errors', async () => {
    getOwnListing
      .mockResolvedValueOnce(makeListing('published'))
      .mockResolvedValueOnce(makeListing('paused'))
      .mockResolvedValueOnce(makeListing('published'))
      .mockResolvedValueOnce(makeListing('archived'));
    pauseListing.mockRejectedValueOnce({ details: { reason: 'stale-listing-request' } });
    resumeListing.mockResolvedValueOnce(undefined);
    archiveListing.mockResolvedValueOnce(undefined);

    const fixture = TestBed.createComponent(ListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    const component = fixture.componentInstance;

    await component.performAction('pause');
    expect(component.listing()?.status).toBe('paused');
    expect(component.actionError()).toContain('This listing changed.');

    component.requestPublicationReview('resume');
    await component.confirmPublicationReview('resume');
    expect(resumeListing).toHaveBeenCalledWith('listing-1', expect.any(String), true);
    expect(component.listing()?.status).toBe('published');

    await component.performAction('archive');
    expect(archiveListing).toHaveBeenCalledWith('listing-1', expect.any(String));
    expect(component.listing()?.status).toBe('archived');
  });

  it('shows a clear unavailable state for a missing listing', async () => {
    const fixture = TestBed.createComponent(ListingDetailPageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Listing preview unavailable');
  });
});
