import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { afterEach, vi } from 'vitest';
import { HomePageComponent } from './home-page.component';

describe('HomePageComponent', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('renders skeleton loading state initially and loads nature hero and gallery after timeout', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('.skeleton-hero')).toBeTruthy();
    expect(compiled.querySelector('.hero:not(.skeleton-hero)')).toBeNull();

    vi.advanceTimersByTime(300);
    fixture.detectChanges();

    expect(compiled.querySelector('.skeleton-hero')).toBeNull();
    expect(compiled.querySelector('.hero h1')?.textContent).toContain(
      'Where shall we go next?',
    );
    expect(compiled.querySelector('.hero-bg-img')?.getAttribute('src')).toContain(
      '/assets/images/hero_alpine_lake_',
    );
    expect(compiled.querySelectorAll('.gallery-card').length).toBe(4);
    expect(compiled.querySelectorAll('.stay-card').length).toBe(4);
    expect(compiled.querySelector('.principles h2')?.textContent).toContain(
      'Make room for connection.',
    );
  });

  it('searches a suggested destination through Explore', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    vi.advanceTimersByTime(300);
    fixture.detectChanges();

    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const suggestion = fixture.nativeElement.querySelector(
      '.suggestions button',
    ) as HTMLButtonElement;
    suggestion.click();
    fixture.detectChanges();

    expect(
      (fixture.nativeElement.querySelector('#destination') as HTMLInputElement)
        .value,
    ).toBe('Lisbon');

    fixture.componentInstance.search();

    expect(navigate).toHaveBeenCalledWith(['/explore'], {
      queryParams: { destination: 'Lisbon' },
    });
  });

  it('submits multi-field hero search criteria through DOM submit event', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    vi.advanceTimersByTime(300);
    fixture.detectChanges();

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

  it('routes curated stay actions through Explore', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    vi.advanceTimersByTime(300);
    fixture.detectChanges();

    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);
    const compiled = fixture.nativeElement as HTMLElement;
    const stayButton = compiled.querySelector('.stay-cta') as HTMLButtonElement;
    const destination = stayButton.querySelector('span')?.textContent?.trim().replace(/^Explore\s*/, '');

    stayButton.click();
    expect(navigate).toHaveBeenLastCalledWith(['/explore'], {
      queryParams: { destination },
    });

    (compiled.querySelector('.view-all-btn') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenLastCalledWith(['/explore'], {
      queryParams: {},
    });
  });

  it('cycles destination gallery and opens lightbox viewer on photo click', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    vi.advanceTimersByTime(300);
    fixture.detectChanges();

    const compiled = fixture.nativeElement as HTMLElement;
    const initialFirstTitle = compiled.querySelector('.gallery-card h3')?.textContent;

    const nextBtn = compiled.querySelector(
      'button[aria-label="Next gallery photos"]',
    ) as HTMLButtonElement;
    nextBtn.click();
    fixture.detectChanges();

    const updatedFirstTitle = compiled.querySelector('.gallery-card h3')?.textContent;
    expect(updatedFirstTitle).not.toBe(initialFirstTitle);

    const firstCard = compiled.querySelector('.gallery-card') as HTMLButtonElement;
    firstCard.click();
    fixture.detectChanges();

    expect(compiled.querySelector('.lightbox-dialog')).toBeTruthy();
    const closeBtn = compiled.querySelector('.lightbox-close') as HTMLButtonElement;
    closeBtn.click();
    fixture.detectChanges();
    expect(compiled.querySelector('.lightbox-dialog')).toBeNull();
  });
});
