import { isPlatformBrowser } from '@angular/common';
import { Injectable, PLATFORM_ID, inject, signal } from '@angular/core';

export type ShareResult = 'shared' | 'copied' | 'dismissed' | 'error';

export interface ShareDataPayload {
  title?: string;
  text?: string;
  url?: string;
}

@Injectable({ providedIn: 'root' })
export class ShareService {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly isBrowser = isPlatformBrowser(this.platformId);
  readonly lastShareStatus = signal<ShareResult | null>(null);
  readonly feedbackMessage = signal('');

  async share(payload: ShareDataPayload): Promise<ShareResult> {
    if (!this.isBrowser || typeof window === 'undefined') {
      this.lastShareStatus.set('error');
      this.feedbackMessage.set('Sharing is not available on this server environment.');
      return 'error';
    }

    const shareUrl = payload.url ?? window.location.href;
    const shareTitle = payload.title ?? document.title;
    const shareText = payload.text ?? '';

    // 1. Attempt Native Web Share API if available
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: shareTitle,
          text: shareText,
          url: shareUrl,
        });
        this.lastShareStatus.set('shared');
        this.feedbackMessage.set('Shared successfully!');
        return 'shared';
      } catch (error: unknown) {
        if (typeof error === 'object' && error !== null && 'name' in error && error.name === 'AbortError') {
          this.lastShareStatus.set('dismissed');
          this.feedbackMessage.set('Share cancelled.');
          return 'dismissed';
        }
        // Fall back to clipboard if native share rejected for non-abort reason
      }
    }

    // 2. Clipboard Fallback
    try {
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        const textToCopy = shareText ? `${shareText}\n${shareUrl}` : shareUrl;
        await navigator.clipboard.writeText(textToCopy);
        this.lastShareStatus.set('copied');
        this.feedbackMessage.set('Link copied to clipboard!');
        return 'copied';
      } else {
        // Fallback textarea
        const textArea = document.createElement('textarea');
        textArea.value = shareUrl;
        textArea.style.position = 'fixed';
        textArea.style.opacity = '0';
        document.body.appendChild(textArea);
        textArea.focus();
        textArea.select();
        const successful = document.execCommand('copy');
        document.body.removeChild(textArea);
        if (successful) {
          this.lastShareStatus.set('copied');
          this.feedbackMessage.set('Link copied to clipboard!');
          return 'copied';
        }
      }
    } catch (error) {
      console.error('Could not copy link to clipboard', error);
    }

    this.lastShareStatus.set('error');
    this.feedbackMessage.set('Could not share or copy link.');
    return 'error';
  }

  clearFeedback(): void {
    this.feedbackMessage.set('');
    this.lastShareStatus.set(null);
  }
}
