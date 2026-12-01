import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { vi } from 'vitest';
import { ChatService } from '../../../core/services/chat.service';
import { ChatbotPanelComponent } from './chatbot-panel.component';

describe('ChatbotPanelComponent message interactions', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('supports reacting to messages, replying with quoted context, and deleting messages', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ reply: 'Bring comfortable walking shoes for Kyoto.' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ reply: 'Yes, pack a light rain jacket too.' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    await TestBed.configureTestingModule({
      imports: [ChatbotPanelComponent],
      providers: [provideRouter([])],
    }).compileComponents();

    const chat = TestBed.inject(ChatService);
    chat.clearActiveConversation();

    const fixture = TestBed.createComponent(ChatbotPanelComponent);
    fixture.detectChanges();

    await chat.sendMessage('What should I pack for Kyoto?');
    fixture.detectChanges();

    expect(chat.messages().length).toBe(2);
    const [userMsg, guideMsg] = chat.messages();

    fixture.componentInstance.toggleReactionPicker(guideMsg.id);
    fixture.detectChanges();
    fixture.componentInstance.reactToMessage(guideMsg.id, '❤️');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('❤️');
    expect(chat.messages()[1].reactions).toEqual({ '❤️': ['local-user'] });

    fixture.componentInstance.startReply(guideMsg);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Replying to Local Travel Guide');

    fixture.componentInstance.promptControl.setValue('Should I also pack rain gear?');
    await fixture.componentInstance.submitMessage();
    fixture.detectChanges();

    expect(chat.messages().length).toBe(4);
    expect(chat.messages()[2].replyTo?.messageId).toBe(guideMsg.id);
    expect(fixture.nativeElement.textContent).toContain('Bring comfortable walking shoes for Kyoto.');
    expect(fetchMock).toHaveBeenCalledTimes(2);

    fixture.componentInstance.requestDelete(userMsg.id);
    fixture.detectChanges();
    fixture.componentInstance.confirmDelete(userMsg.id);
    fixture.detectChanges();
    expect(chat.messages().some((item) => item.id === userMsg.id)).toBe(false);
    expect(chat.messages().length).toBe(3);

    fixture.destroy();
  });
});
