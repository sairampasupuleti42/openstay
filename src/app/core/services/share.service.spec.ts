import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ShareService } from './share.service';

describe('ShareService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('uses navigator.share when available and succeeds', async () => {
    const shareMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {
      writable: true,
      configurable: true,
      value: shareMock,
    });

    const service = TestBed.inject(ShareService);
    const result = await service.share({ title: 'Test Stay', url: 'https://openstay.org/listings/1' });

    expect(result).toBe('shared');
    expect(shareMock).toHaveBeenCalledWith({
      title: 'Test Stay',
      text: '',
      url: 'https://openstay.org/listings/1',
    });
    expect(service.feedbackMessage()).toContain('Shared successfully');
  });

  it('falls back to clipboard writeText when navigator.share is unavailable', async () => {
    Object.defineProperty(navigator, 'share', {
      writable: true,
      configurable: true,
      value: undefined,
    });

    const writeTextMock = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      writable: true,
      configurable: true,
      value: { writeText: writeTextMock },
    });

    const service = TestBed.inject(ShareService);
    const result = await service.share({ title: 'Test Stay', url: 'https://openstay.org/listings/2' });

    expect(result).toBe('copied');
    expect(writeTextMock).toHaveBeenCalledWith('https://openstay.org/listings/2');
    expect(service.feedbackMessage()).toContain('Link copied');
  });
});
