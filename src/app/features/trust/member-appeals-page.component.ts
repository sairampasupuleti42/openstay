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
  styles: `
    :host { display: block; min-height: 80vh; background: var(--openstay-cream); }
    .page { width: min(100%, 900px); margin: auto; padding: clamp(28px, 6vw, 64px) 16px 76px; }
    .panel, .entry, .state { padding: clamp(20px, 4vw, 30px); border: 1px solid var(--openstay-border); border-radius: var(--openstay-card-radius); background: var(--openstay-warm-white); box-shadow: var(--openstay-soft-shadow); }
    .eyebrow { color: var(--openstay-forest); font-size: 12px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 10px 0; font-size: clamp(34px, 7vw, 52px); line-height: 1.05; }
    .muted, .intro { color: var(--openstay-muted); line-height: 1.65; }
    .list { display: grid; gap: 12px; margin-top: 16px; }
    .entry { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 14px; padding: 18px 22px; box-shadow: none; }
    .entry h2 { margin: 0 0 4px; font-size: 18px; }
    form { display: grid; gap: 12px; margin-top: 20px; }
    mat-form-field { width: 100%; }
    button, a[mat-stroked-button] { min-height: 46px; border-radius: 999px; }
    .primary { background: var(--openstay-forest); color: #fff; }
    .error { color: #a4262c; }
  `,
})
export class MemberAppealsPageComponent implements OnInit {
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly loading = signal(true);
  readonly submitting = signal(false);
  readonly error = signal('');
  readonly success = signal('');
  readonly decisions = signal<AppealableDecision[]>([]);
  readonly appeals = signal<ModerationAppealSummary[]>([]);
  readonly selectedDecision = signal<AppealableDecision | null>(null);
  readonly selectedAppeal = signal<ModerationAppeal | null>(null);
  readonly form = this.formBuilder.group({
    reason: this.formBuilder.control('', [
      Validators.required,
      Validators.maxLength(4000),
    ]),
  });

  ngOnInit(): void {
    void this.load();
  }

  async load(): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const [decisions, appeals] = await Promise.all([
        this.service.listAppealableDecisions(null),
        this.service.listAppeals(null),
      ]);
      this.decisions.set(decisions.items);
      this.appeals.set(appeals.items);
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
    this.selectedAppeal.set(null);
    this.success.set('');
    this.form.reset({ reason: '' });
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
        idempotencyKey: crypto.randomUUID(),
      });
      this.selectedDecision.set(null);
      this.success.set('Your appeal was submitted. The original decision remains in effect while it is reviewed.');
      await this.load();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
