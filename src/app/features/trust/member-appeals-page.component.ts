import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import {
  AppealableDecision,
  ModerationAppeal,
  ModerationAppealSummary,
} from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

interface CommunityModerationDecision {
  decisionActionId: string;
  targetType: 'communityPost' | 'communityComment';
  targetId: string;
  reason: string;
  body: string | null;
  status: string;
  appealDeadline: string;
  canAppeal: boolean;
  createdAt: string;
}

interface StayReviewModerationDecision {
  decisionActionId: string;
  rating: number;
  text: string | null;
  status: string;
  outcome: string | null;
  appealDeadline: string;
  canAppeal: boolean;
  createdAt: string;
}

@Component({
  selector: 'app-member-appeals-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './member-appeals-page.component.html',
  styleUrl: './member-appeals-page.component.scss',
})
export class MemberAppealsPageComponent implements OnInit {
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly decisions = signal<AppealableDecision[]>([]);
  readonly communityDecisions = signal<CommunityModerationDecision[]>([]);
  readonly reviewDecisions = signal<StayReviewModerationDecision[]>([]);
  readonly appeals = signal<ModerationAppealSummary[]>([]);
  readonly selectedDecision = signal<AppealableDecision | null>(null);
  readonly selectedCommunityDecision = signal<CommunityModerationDecision | null>(null);
  readonly selectedAppeal = signal<ModerationAppeal | null>(null);
  readonly form = this.formBuilder.group({
    reason: this.formBuilder.control('', [
      Validators.required,
      Validators.maxLength(4000),
    ]),
    additionalEvidence: this.formBuilder.control('', Validators.maxLength(8000)),
  });

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const [decisions, appeals, communityDecisions, reviewDecisions] = await Promise.all([
        this.service.listAppealableDecisions(null),
        this.service.listAppeals(null),
        this.service.listMyCommunityModerationDecisions(),
        this.service.listMyStayReviewModerationDecisions(),
      ]);
      this.decisions.set(decisions.items);
      this.appeals.set(appeals.items);
      this.communityDecisions.set(communityDecisions.items);
      this.reviewDecisions.set(reviewDecisions.items);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async viewAppeal(appealId: string): Promise<void> {
    this.error.set('');
    try {
      this.selectedAppeal.set(await this.service.getAppeal(appealId));
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    }
  }

  beginAppeal(decision: AppealableDecision): void {
    this.selectedDecision.set(decision);
    this.selectedCommunityDecision.set(null);
    this.selectedAppeal.set(null);
    this.success.set('');
    this.form.reset({ reason: '', additionalEvidence: '' });
  }

  beginCommunityAppeal(decision: CommunityModerationDecision): void {
    this.selectedCommunityDecision.set(decision);
    this.selectedAppeal.set(null);
    this.success.set('');
    this.form.reset({ reason: '', additionalEvidence: '' });
    this.selectedDecision.set({
      decisionActionId: decision.decisionActionId,
      action: 'community_content_removed',
      scope: null,
      level: 1,
      reason: decision.reason,
      restrictionEndsAt: null,
      createdAt: decision.createdAt,
      targetType: decision.targetType,
      targetId: decision.targetId,
      body: decision.body,
      appealDeadline: decision.appealDeadline,
    });
  }

  beginStayReviewAppeal(decision: StayReviewModerationDecision): void {
    this.selectedCommunityDecision.set(null);
    this.selectedAppeal.set(null);
    this.success.set('');
    this.form.reset({ reason: '', additionalEvidence: '' });
    this.selectedDecision.set({
      decisionActionId: decision.decisionActionId,
      action: 'stay_review_hidden',
      scope: null,
      level: 1,
      reason: '',
      restrictionEndsAt: null,
      createdAt: decision.createdAt,
      body: decision.text,
      appealDeadline: decision.appealDeadline,
    });
  }

  async submit(): Promise<void> {
    const decision = this.selectedDecision();
    if (!decision || this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    this.submitting.set(true);
    this.error.set('');
    this.success.set('');
    try {
      await this.service.submitAppeal({
        decisionActionId: decision.decisionActionId,
        reason: this.form.controls.reason.value,
        ...(this.form.controls.additionalEvidence.value.trim()
          ? { additionalEvidence: this.form.controls.additionalEvidence.value.trim() } : {}),
        idempotencyKey: crypto.randomUUID(),
      });
      this.selectedDecision.set(null);
      this.selectedCommunityDecision.set(null);
      this.success.set('Your appeal was submitted. The original decision remains in effect while it is reviewed.');
      await this.load();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
