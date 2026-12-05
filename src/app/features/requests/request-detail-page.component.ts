import { Component, OnInit, inject, signal } from '@angular/core';
import { MatButtonModule } from '@angular/material/button';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import {
  canConfirmStayCompletion,
  canInitiateStayCompletion,
  createAsyncGenerationTracker,
  isAcceptedStayActiveNow,
  isCheckoutDayAwaitingPostCheckout,
  todayCalendarDate,
} from '../../core/hosting/host-traveler-workflow-logic';
import { HostingRequestDetails } from '../../core/models/hosting-request.model';
import { BlockService } from '../../core/services/block.service';
import { ConversationService } from '../../core/services/conversation.service';
import { HostingRequestService } from '../../core/services/hosting-request.service';
import { CompletedStayCredibilityComponent } from '../trust/completed-stay-credibility.component';

@Component({
  selector: 'app-request-detail-page',
  imports: [CompletedStayCredibilityComponent, MatButtonModule, RouterLink],
  templateUrl: './request-detail-page.component.html',
  styleUrl: './request-detail-page.component.scss',
})
export class RequestDetailPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly service = inject(HostingRequestService);
  private readonly blocks = inject(BlockService);
  private readonly conversations = inject(ConversationService);
  private readonly loadTracker = createAsyncGenerationTracker();
  readonly details = signal<HostingRequestDetails | null>(null);
  readonly loading = signal(true);
  readonly error = signal('');
  readonly actionError = signal('');
  readonly success = signal('');
  readonly acting = signal(false);
  readonly completionActing = signal(false);
  readonly reviewActing = signal(false);
  readonly reviewRating = signal(5);
  readonly reviewText = signal('');
  readonly openingConversation = signal(false);
  readonly blockingParticipant = signal(false);
  private requestId = '';

  ngOnInit(): void {
    this.requestId = this.route.snapshot.paramMap.get('requestId') ?? '';
    void this.load();
  }

  async load(): Promise<void> {
    const token = this.loadTracker.next();
    this.loading.set(true);
    this.error.set('');
    try {
      const fresh = await this.service.details(this.requestId, true);
      if (!this.loadTracker.isLatest(token)) return;
      this.details.set(fresh);
    } catch (error) {
      if (!this.loadTracker.isLatest(token)) return;
      this.error.set(this.service.errorMessage(error));
    } finally {
      if (this.loadTracker.isLatest(token)) {
        this.loading.set(false);
      }
    }
  }

  async decide(action: 'accept' | 'decline' | 'cancel'): Promise<void> {
    if (this.acting()) return;
    const descriptions = {
      accept: 'Accept this request and confirm the stay?',
      decline: 'Decline this request?',
      cancel: 'Cancel this request or confirmed stay?',
    };
    if (!window.confirm(descriptions[action])) return;
    this.acting.set(true);
    this.actionError.set('');
    this.success.set('');
    try {
      await this.service.decide(this.requestId, action);
      this.success.set(action === 'accept' ? 'Stay confirmed.' : action === 'decline' ? 'Request declined.' : 'Cancelled.');
      await this.load();
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
    } finally {
      this.acting.set(false);
    }
  }

  async openConversation(): Promise<void> {
    if (this.openingConversation() || this.details()?.status !== 'accepted') return;
    this.openingConversation.set(true);
    this.actionError.set('');
    try {
      const conversation = await this.conversations.open(this.requestId);
      await this.router.navigateByUrl(`/messages/${conversation.conversationId}`);
    } catch (error) {
      this.actionError.set(this.conversations.errorMessage(error));
    } finally {
      this.openingConversation.set(false);
    }
  }

  async blockParticipant(request: HostingRequestDetails): Promise<void> {
    if (this.blockingParticipant() || request.viewerHasBlockedOther) return;
    if (!window.confirm(
      `Block ${request.otherParticipantName || 'this participant'}? This prevents new requests, acceptance, conversations, messages, and reviews. Existing history remains available, and an accepted stay will not be cancelled.`,
    )) return;
    this.blockingParticipant.set(true);
    this.actionError.set('');
    this.success.set('');
    try {
      await this.blocks.blockRequest(this.requestId);
      this.success.set('This participant is blocked from future interactions. Existing history remains available.');
      await this.load();
    } catch (error) {
      this.actionError.set(this.blocks.errorMessage(error));
    } finally {
      this.blockingParticipant.set(false);
    }
  }

  isActiveStayNow(): boolean {
    const request = this.details();
    return Boolean(request && isAcceptedStayActiveNow(request, todayCalendarDate()));
  }

  isCheckoutToday(): boolean {
    const request = this.details();
    return Boolean(
      request && isCheckoutDayAwaitingPostCheckout(
        request.status,
        request.completion.status,
        request.endDate,
        todayCalendarDate(),
      ),
    );
  }

  canStartCompletion(): boolean {
    const request = this.details();
    return Boolean(
      request && canInitiateStayCompletion(
        request.status,
        request.completion.status,
        request.endDate,
        todayCalendarDate(),
      ),
    );
  }

  canConfirmCompletion(): boolean {
    const completion = this.details()?.completion;
    return Boolean(completion && canConfirmStayCompletion(completion));
  }

  async initiateCompletion(): Promise<void> {
    await this.updateCompletion(() => this.service.initiateCompletion(this.requestId));
  }

  async confirmCompletion(): Promise<void> {
    await this.updateCompletion(() => this.service.confirmCompletion(this.requestId));
  }

  async disputeCompletion(): Promise<void> {
    if (!window.confirm('Dispute completion? This stay will remain incomplete and cannot be reviewed.')) return;
    await this.updateCompletion(() => this.service.disputeCompletion(this.requestId));
  }

  setReviewRating(event: Event): void {
    const value = Number((event.target as HTMLSelectElement).value);
    if (Number.isInteger(value) && value >= 1 && value <= 5) this.reviewRating.set(value);
  }

  setReviewText(event: Event): void {
    this.reviewText.set((event.target as HTMLTextAreaElement).value);
  }

  async submitReview(): Promise<void> {
    const request = this.details();
    if (this.reviewActing() || request?.completion.status !== 'completed'
        || request.viewerReviewSubmitted || request.viewerHasBlockedOther) return;
    this.reviewActing.set(true);
    this.actionError.set('');
    this.success.set('');
    try {
      await this.service.submitReview(this.requestId, this.reviewRating(), this.reviewText());
      this.success.set('Your review was submitted.');
      this.reviewText.set('');
      await this.load();
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
    } finally {
      this.reviewActing.set(false);
    }
  }

  private async updateCompletion(
    action: () => Promise<unknown>,
  ): Promise<void> {
    if (this.completionActing()) return;
    this.completionActing.set(true);
    this.actionError.set('');
    this.success.set('');
    try {
      await action();
      this.success.set('Stay completion status updated.');
      await this.load();
    } catch (error) {
      this.actionError.set(this.service.errorMessage(error));
      await this.load();
    } finally {
      this.completionActing.set(false);
    }
  }
}
