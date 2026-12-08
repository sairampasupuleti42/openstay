import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { MainLoadingSkeleton } from './main-loading-skeleton';

describe('MainLoadingSkeleton', () => {
  it('renders loading skeleton structure with shimmer cards', async () => {
    await TestBed.configureTestingModule({
      imports: [MainLoadingSkeleton],
    }).compileComponents();

    const fixture = TestBed.createComponent(MainLoadingSkeleton);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('.main-skeleton')).toBeTruthy();
    expect(element.querySelectorAll('.skeleton-card').length).toBeGreaterThan(0);
  });
});
