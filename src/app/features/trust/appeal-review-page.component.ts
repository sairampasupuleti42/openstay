import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import { ModerationAppealReviewSummary } from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

@Component({
  selector: 'app-appeal-review-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './appeal-review-page.component.html',
  styleUrl: './appeal-review-page.component.scss',
})
export class AppealReviewPageComponent implements OnInit {
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly appeals = signal<ModerationAppealReviewSummary[]>([]);
  readonly selected = signal<ModerationAppealReviewSummary | null>(null);
  readonly claimedAppealId = signal<string | null>(null);
  readonly nextCursor = signal<string | null>(null);
  readonly form = this.formBuilder.group({
    outcome: this.formBuilder.control<'upheld' | 'overturned' | 'modified'>('upheld', Validators.required),
    level: this.formBuilder.control('', Validators.pattern(/^[1-5]$/)),
    reason: this.formBuilder.control('', [Validators.required, Validators.maxLength(2000)]),
  });

  ngOnInit(): void {
    void this.load();
  }

  async load(more = false): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const page = await this.service.listAppealsForReview(more ? this.nextCursor() : null);
      this.appeals.set(more ? [...this.appeals(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async claim(appeal: ModerationAppealReviewSummary): Promise<void> {
    this.error.set('');
    this.message.set('');
    try {
      await this.service.claimAppeal(appeal.appealId);
      this.selected.set({ ...appeal, status: 'under_review' });
      this.claimedAppealId.set(appeal.appealId);
      this.form.reset({ outcome: 'upheld', level: '', reason: '' });
      this.message.set('Appeal assigned to you. Review the decision and member explanation before deciding.');
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    }
  }

  async decide(): Promise<void> {
    const appeal = this.selected();
    const { outcome, level, reason } = this.form.getRawValue();
    if (!appeal || this.claimedAppealId() !== appeal.appealId
        || appeal.status !== 'under_review' || this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    if (outcome === 'modified' && !level) {
      this.form.controls.level.setErrors({ required: true });
      this.form.controls.level.markAsTouched();
      return;
    }
    this.submitting.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.decideAppeal({
        appealId: appeal.appealId,
        outcome,
        ...(outcome === 'modified' ? { level: Number(level) } : {}),
        reason,
        idempotencyKey: crypto.randomUUID(),
      });
      this.message.set(`Appeal decision recorded: ${outcome}.`);
      this.selected.set(null);
      this.claimedAppealId.set(null);
      await this.load();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
