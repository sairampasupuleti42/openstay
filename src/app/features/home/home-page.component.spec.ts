import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import { PublicListingPage } from '../../core/models/listing.model';
import { ListingService } from '../../core/services/listing.service';
import { HomePageComponent } from './home-page.component';

const publishedPage: PublicListingPage = {
  items: [{
    listingId: 'published-listing-1',
    title: 'A welcoming stay near the centre',
    country: 'New Zealand',
    city: 'Wellington',
    accommodationType: 'private_room',
    guestCapacity: 2,
  }],
  nextCursor: null,
  hasMore: false,
};

describe('HomePageComponent', () => {
  const searchPublishedListings = vi.fn();
  const getErrorMessage = vi.fn((error: unknown) =>
    error instanceof Error ? error.message : 'Something went wrong.',
  );

  beforeEach(async () => {
    vi.clearAllMocks();
    searchPublishedListings.mockResolvedValue(publishedPage);
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [
        provideRouter([]),
        {
          provide: ListingService,
          useValue: { searchPublishedListings, getErrorMessage },
        },
      ],
    }).compileComponents();
  });

  it('loads published stays and uses the shared listing card without fabricated ratings or photos', async () => {
    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(searchPublishedListings).toHaveBeenCalledWith({}, 6);
    expect(fixture.nativeElement.textContent).toContain('A welcoming stay near the centre');
    expect(fixture.nativeElement.textContent).toContain('Wellington, New Zealand');
    expect(fixture.nativeElement.textContent).toContain("Listing photos aren't available here yet");
    expect(fixture.nativeElement.querySelector('.stay-rating')).toBeNull();
    expect(fixture.nativeElement.textContent).not.toContain('Rated');
  });

  it('submits supported hero filters through Explore', async () => {
    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();

    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    fixture.componentInstance.destinationControl.setValue('Kyoto');
    fixture.componentInstance.accommodationControl.setValue('entire_home');
    fixture.componentInstance.guestsControl.setValue(2);
    fixture.detectChanges();

    const form = fixture.nativeElement.querySelector('form.destination-search') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));

    expect(navigate).toHaveBeenCalledWith(['/explore'], {
      queryParams: {
        destination: 'Kyoto',
        accommodationType: 'entire_home',
        minimumGuests: 2,
      },
    });
  });

  it('shows a real empty state when no published stays are returned', async () => {
    searchPublishedListings.mockResolvedValueOnce({
      items: [],
      nextCursor: null,
      hasMore: false,
    });
    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('New places are being shared.');
    expect(fixture.nativeElement.textContent).not.toContain('Guest favorite');
  });

  it('shows a retryable error when the published-stay query fails', async () => {
    searchPublishedListings
      .mockRejectedValueOnce(new Error('The stays are temporarily unavailable.'))
      .mockResolvedValueOnce(publishedPage);
    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.querySelector('[role="alert"]')?.textContent)
      .toContain('The stays are temporarily unavailable.');
    const compiled = fixture.nativeElement as HTMLElement;
    const retryButton = Array.from(compiled.querySelectorAll('button'))
      .find((button) => button.textContent?.includes('Try again'));
    expect(retryButton).toBeTruthy();
    retryButton?.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('A welcoming stay near the centre');
    expect(searchPublishedListings).toHaveBeenCalledTimes(2);
  });
});
