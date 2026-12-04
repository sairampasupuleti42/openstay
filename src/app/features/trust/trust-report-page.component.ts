import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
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
import { HostingRequest } from '../../core/models/hosting-request.model';
import { HostingRequestService } from '../../core/services/hosting-request.service';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

type RequestKind = 'mine' | 'incoming';
interface RequestHistory {
  items: HostingRequest[];
  cursor: string | null;
  loading: boolean;
  loaded: boolean;
  error: string;
}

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
  styleUrl: './trust-report-page.component.scss',
})
export class TrustReportPageComponent implements OnInit {
  private readonly route = inject(ActivatedRoute);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  private readonly service = inject(TrustSafetyService);
  private readonly requests = inject(HostingRequestService);
  private readonly destroyRef = inject(DestroyRef);
  readonly loading = signal(false);
  readonly loadingReports = signal(true);
  readonly canOverrideRateLimit = signal(false);
  readonly staffAccessError = signal('');
  readonly error = signal('');
  readonly success = signal('');
  readonly reports = signal<ReporterReport[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly requestKinds: { kind: RequestKind; label: string }[] = [
    { kind: 'mine', label: 'My requests and stays' },
    { kind: 'incoming', label: 'Incoming requests and stays' },
  ];
  readonly requestHistory = signal<Record<RequestKind, RequestHistory>>({
    mine: { items: [], cursor: null, loading: false, loaded: false, error: '' },
    incoming: { items: [], cursor: null, loading: false, loaded: false, error: '' },
  });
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
    { value: 'communityPost', label: 'Community post' },
    { value: 'communityComment', label: 'Community comment' },
  ];
  readonly form = this.formBuilder.group({
    targetType: this.formBuilder.control<TrustReportTargetType>('hostingRequest', Validators.required),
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
    const target = this.targetTypes.find((option) => option.value === targetType);
    if (target && targetId) {
      this.form.patchValue({
        targetType: target.value,
        targetId,
      });
    }
    this.form.controls.targetType.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((type) => {
      this.form.controls.targetId.setValue('');
      if (type === 'hostingRequest') this.loadRequestHistory();
    });
    if (this.form.controls.targetType.value === 'hostingRequest') this.loadRequestHistory();
    void this.loadStaffAccess();
    void this.loadReports();
  }

  private loadRequestHistory(): void {
    for (const { kind } of this.requestKinds) {
      const state = this.requestHistory()[kind];
      if (!state.loaded && !state.loading) void this.loadRequests(kind);
    }
  }

  async loadRequests(kind: RequestKind, more = false): Promise<void> {
    const state = this.requestHistory()[kind];
    if (state.loading || (more && !state.cursor)) return;
    this.setRequestHistory(kind, { ...state, loading: true, error: '' });
    try {
      const page = await this.requests.list(kind, more ? state.cursor : null);
      this.setRequestHistory(kind, {
        items: more ? [...state.items, ...page.items] : page.items,
        cursor: page.nextCursor, loading: false, loaded: true, error: '',
      });
    } catch (error) {
      this.setRequestHistory(kind, { ...state, loading: false, error: this.requests.errorMessage(error) });
    }
  }

  private setRequestHistory(kind: RequestKind, state: RequestHistory): void {
    this.requestHistory.update((history) => ({ ...history, [kind]: state }));
  }

  hasSelectedRequest(): boolean {
    const id = this.form.controls.targetId.value;
    return this.requestKinds.some(({ kind }) =>
      this.requestHistory()[kind].items.some((item) => item.requestId === id));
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
