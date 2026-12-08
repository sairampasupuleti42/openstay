import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { describe, expect, it } from 'vitest';
import { OpenstayStatusPageComponent } from './openstay-status-page.component';

describe('OpenstayStatusPageComponent', () => {
  it('renders status dashboard metrics and diagnostic controls', async () => {
    await TestBed.configureTestingModule({
      imports: [OpenstayStatusPageComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const fixture = TestBed.createComponent(OpenstayStatusPageComponent);
    fixture.detectChanges();

    const element = fixture.nativeElement as HTMLElement;
    expect(element.querySelector('h1')?.textContent).toContain('Openstay System Status & Diagnostics');
    expect(element.querySelector('.metrics-grid')).toBeTruthy();
  });
});
