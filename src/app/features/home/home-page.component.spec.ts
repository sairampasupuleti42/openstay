import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { vi } from 'vitest';
import { HomePageComponent } from './home-page.component';

describe('HomePageComponent', () => {
  it('renders skeleton loading state initially and loads content after timeout', async () => {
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

    vi.advanceTimersByTime(400);
    fixture.detectChanges();

    expect(compiled.querySelector('.skeleton-hero')).toBeNull();
    expect(compiled.querySelector('.hero h1')?.textContent).toContain(
      'Where shall we go next?',
    );
    expect(
      compiled.querySelector('.destination-search button')?.textContent,
    ).toContain('Explore');
    expect(compiled.querySelector('.principles h2')?.textContent).toContain(
      'Make room for connection.',
    );
    vi.useRealTimers();
  });

  it('searches a suggested destination through Explore', async () => {
    vi.useFakeTimers();
    await TestBed.configureTestingModule({
      imports: [HomePageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(HomePageComponent);
    fixture.detectChanges();
    vi.advanceTimersByTime(400);
    fixture.detectChanges();

    const router = TestBed.inject(Router);
    const navigate = vi.spyOn(router, 'navigate').mockResolvedValue(true);

    const suggestion = fixture.nativeElement.querySelector(
      '.suggestions button',
    ) as HTMLButtonElement;
    suggestion.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(
      (fixture.nativeElement.querySelector('#destination') as HTMLInputElement)
        .value,
    ).toBe('Lisbon');

    fixture.componentInstance.search();

    expect(navigate).toHaveBeenCalledWith(['/explore'], {
      queryParams: { destination: 'Lisbon' },
    });
    vi.useRealTimers();
  });
});
