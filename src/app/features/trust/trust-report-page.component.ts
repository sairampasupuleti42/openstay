import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { ActivatedRoute, RouterLink } from '@angular/router';
import {
  ReporterReport,
  TrustReportCategory,
  TrustReportTargetType,
} from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

@Component({
  selector: 'app-trust-report-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './trust-report-page.component.html',
  styles: `
    :host { display: block; min-height: 80vh; background: var(--openstay-cream); }
    .page { width: min(100%, 820px); margin: auto; padding: clamp(28px, 6vw, 64px) 16px 76px; }
    .panel, .report, .state { padding: clamp(20px, 4vw, 30px); border: 1px solid var(--openstay-border); border-radius: var(--openstay-card-radius); background: var(--openstay-warm-white); box-shadow: var(--openstay-soft-shadow); }
    .eyebrow { color: var(--openstay-forest); font-size: 12px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 10px 0; font-size: clamp(34px, 7vw, 52px); line-height: 1.05; }
    .intro, .muted { color: var(--openstay-muted); line-height: 1.65; }
    form { display: grid; gap: 12px; margin-top: 24px; }
    mat-form-field { width: 100%; }
    .actions { display: flex; flex-wrap: wrap; gap: 10px; }
    .actions button { min-height: 48px; border-radius: 999px; }
    .primary { background: var(--openstay-forest); color: #fff; }
    .list { display: grid; gap: 12px; margin-top: 16px; }
    .report { padding: 18px 22px; box-shadow: none; }
    .error { color: #a4262c; }
    @media (max-width: 600px) { .actions { flex-direction: column; } }
  `,
})
export class TrustReportPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  private readonly service = inject(TrustSafetyService);
  readonly loading = signal(false);
  readonly loadingReports = signal(true);
  readonly canOverrideRateLimit = signal(false);
  readonly staffAccessError = signal('');
  readonly error = signal('');
  readonly success = signal('');
  readonly reports = signal<ReporterReport[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly categories: { value: TrustReportCategory; label: string }[] = [
    { value: 'SAFETY', label: 'Safety' },
    { value: 'FRAUD', label: 'Fraud' },
    { value: 'IDENTITY', label: 'Identity' },
    { value: 'BEHAVIOUR', label: 'Behaviour' },
    { value: 'LISTING', label: 'Listing' },
    { value: 'OTHER', label: 'Other' },
  ];
  readonly targetTypes: { value: TrustReportTargetType; label: string }[] = [
    { value: 'user', label: 'Member' },
    { value: 'listing', label: 'Listing' },
    { value: 'hostingRequest', label: 'Stay or request' },
    { value: 'conversationMessage', label: 'Conversation message' },
    { value: 'stayReview', label: 'Stay review' },
  ];
  readonly form = this.formBuilder.group({
    targetType: this.formBuilder.control<TrustReportTargetType>('user', Validators.required),
    targetId: this.formBuilder.control('', [Validators.required, Validators.maxLength(256)]),
    category: this.formBuilder.control<TrustReportCategory>('SAFETY', Validators.required),
    description: this.formBuilder.control('', [
      Validators.required,
      Validators.maxLength(2000),
    ]),
    rateLimitOverrideReason: this.formBuilder.control('', Validators.maxLength(500)),
  });

  ngOnInit(): void {
    const query = this.route.snapshot.queryParamMap;
    const targetType = query.get('targetType');
    const targetId = query.get('targetId');
    if (this.targetTypes.some((option) => option.value === targetType) && targetId) {
      this.form.patchValue({
        targetType: targetType as TrustReportTargetType,
        targetId,
      });
    }
    void this.loadStaffAccess();
    void this.loadReports();
  }

  async loadStaffAccess(): Promise<void> {
    this.staffAccessError.set('');
    try {
      const access = await this.service.getStaffAccess();
      this.canOverrideRateLimit.set(access.role === 'SUPER_ADMIN');
    } catch (error) {
      this.staffAccessError.set(this.service.errorMessage(error));
    }
  }

  async submit(): Promise<void> {
    if (this.form.invalid || this.loading()) {
      this.form.markAllAsTouched();
      return;
    }
    this.loading.set(true);
    this.error.set('');
    this.success.set('');
    const value = this.form.getRawValue();
    const { rateLimitOverrideReason, ...report } = value;
    const overrideReason = rateLimitOverrideReason.trim();
    try {
      await this.service.submitReport({
        ...report,
        ...(this.canOverrideRateLimit() && overrideReason
          ? { rateLimitOverrideReason: overrideReason }
          : {}),
        idempotencyKey: crypto.randomUUID(),
      });
      this.success.set('Your report was submitted privately. It does not automatically restrict anyone.');
      this.form.controls.description.reset('');
      this.form.controls.rateLimitOverrideReason.reset('');
      await this.loadReports();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async loadReports(more = false): Promise<void> {
    this.loadingReports.set(true);
    this.error.set('');
    try {
      const page = await this.service.listReports(more ? this.nextCursor() : null);
      this.reports.set(more ? [...this.reports(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loadingReports.set(false);
    }
  }
}
