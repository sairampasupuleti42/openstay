import { TestBed } from '@angular/core/testing';
import { describe, expect, it, vi } from 'vitest';
import { ShareService } from '../../../core/services/share.service';
import { ShareButtonComponent } from './share-button.component';

describe('ShareButtonComponent', () => {
  it('renders share button and triggers ShareService on click', async () => {
    const shareMock = vi.fn().mockResolvedValue('copied');
    await TestBed.configureTestingModule({
      imports: [ShareButtonComponent],
      providers: [{ provide: ShareService, useValue: { share: shareMock, feedbackMessage: () => '' } }],
    }).compileComponents();

    const fixture = TestBed.createComponent(ShareButtonComponent);
    fixture.componentRef.setInput('title', 'Wonderful Stay');
    fixture.componentRef.setInput('url', 'https://openstay.org/listings/10');
    fixture.detectChanges();

    const button = fixture.nativeElement.querySelector('.share-btn') as HTMLButtonElement;
    expect(button).toBeTruthy();

    button.click();
    await fixture.whenStable();

    expect(shareMock).toHaveBeenCalledWith({
      title: 'Wonderful Stay',
      text: '',
      url: 'https://openstay.org/listings/10',
    });
  });
});
