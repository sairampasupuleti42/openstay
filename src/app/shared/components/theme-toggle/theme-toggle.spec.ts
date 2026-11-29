import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeService } from '../../../services/theme.service';
import { ThemeToggle } from './theme-toggle';

describe('ThemeToggle', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [ThemeToggle],
      providers: [ThemeService],
    }).compileComponents();
  });

  it('renders theme toggle button and switches theme state', () => {
    const fixture = TestBed.createComponent(ThemeToggle);
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('.theme-toggle-btn') as HTMLButtonElement;
    expect(button).toBeTruthy();

    const themeService = TestBed.inject(ThemeService);
    const initialMode = themeService.isDarkMode();

    button.click();
    fixture.detectChanges();

    expect(themeService.isDarkMode()).toBe(!initialMode);
  });
});
