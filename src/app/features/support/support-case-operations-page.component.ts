import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import {
  SupportCase,
  SupportCaseMetrics,
  SupportCaseStatus,
  SupportCaseSummary,
} from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

const SUPPORT_STATUSES: SupportCaseStatus[] = [
  'submitted',
  'in_progress',
  'waiting_for_member',
  'resolved',
  'closed',
];

@Component({
  selector: 'app-support-case-operations-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './support-case-operations-page.component.html',
  styleUrl: './support-case-operations-page.component.scss',
})
export class SupportCaseOperationsPageComponent implements OnInit {
  private readonly service = inject(TrustSafetyService);
  private readonly auth = inject(AuthService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly currentStaffUid = this.auth.currentUser?.uid ?? '';
  readonly statuses = SUPPORT_STATUSES;
  readonly loading = signal(false);
  readonly loadingCase = signal(false);
  readonly loadingMetrics = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly metricsError = signal('');
  readonly message = signal('');
  readonly cases = signal<SupportCaseSummary[]>([]);
  readonly selectedCase = signal<SupportCase | null>(null);
  readonly metrics = signal<SupportCaseMetrics | null>(null);
  readonly nextCursor = signal<string | null>(null);
  readonly filterStatus = signal<SupportCaseStatus | ''>('');
  readonly confirmClose = signal(false);
  readonly assignmentForm = this.formBuilder.group({
    assigneeUid: this.formBuilder.control(this.currentStaffUid),
    reason: this.formBuilder.control('', [Validators.required, Validators.maxLength(500)]),
  });
  readonly statusForm = this.formBuilder.group({
    reason: this.formBuilder.control('', [Validators.required, Validators.maxLength(500)]),
  });
  readonly noteForm = this.formBuilder.group({
    note: this.formBuilder.control('', [Validators.required, Validators.maxLength(4000)]),
  });

  ngOnInit(): void {
    void this.load();
  }

  async load(more = false): Promise<void> {
    if (this.loading() || (more && !this.nextCursor())) return;
    this.loading.set(true);
    this.error.set('');
    const jobs: Promise<void>[] = [this.loadCases(more)];
    if (!more) jobs.push(this.loadMetrics());
    await Promise.all(jobs);
    this.loading.set(false);
  }

  async setFilter(value: SupportCaseStatus | ''): Promise<void> {
    this.filterStatus.set(value);
    this.nextCursor.set(null);
    this.selectedCase.set(null);
    await this.load();
  }

  async openCase(caseId: string): Promise<void> {
    this.loadingCase.set(true);
    this.error.set('');
    this.confirmClose.set(false);
    try {
      const item = await this.service.getSupportCase(caseId);
      this.selectedCase.set(item);
      this.assignmentForm.patchValue({ assigneeUid: item.assignedTo ?? this.currentStaffUid, reason: '' });
      this.statusForm.controls.reason.reset('');
      this.noteForm.controls.note.reset('');
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loadingCase.set(false);
    }
  }

  async assignCase(): Promise<void> {
    const current = this.selectedCase();
    const { assigneeUid, reason } = this.assignmentForm.getRawValue();
    if (!current || this.assignmentForm.invalid || this.saving()) {
      this.assignmentForm.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      const result = await this.service.assignSupportCase({
        caseId: current.caseId,
        assigneeUid: assigneeUid.trim() || null,
        reason,
      });
      this.assignmentForm.controls.reason.reset('');
      this.message.set(result.changed ? 'Case assignment updated.' : 'Case is already assigned as requested.');
      await this.refreshSelectedCase(current.caseId);
      await this.loadMetrics();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async updateStatus(nextStatus: SupportCaseStatus): Promise<void> {
    const current = this.selectedCase();
    if (!current || this.statusForm.invalid || this.saving()) {
      this.statusForm.markAllAsTouched();
      return;
    }
    if (nextStatus === 'closed' && !this.confirmClose()) {
      this.confirmClose.set(true);
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.updateSupportCaseStatus({
        caseId: current.caseId,
        expectedStatus: current.status,
        status: nextStatus,
        reason: this.statusForm.controls.reason.value,
      });
      this.statusForm.controls.reason.reset('');
      this.confirmClose.set(false);
      this.message.set(`Case status updated to ${this.label(nextStatus)}.`);
      await this.refreshSelectedCase(current.caseId);
      await this.loadMetrics();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async addNote(): Promise<void> {
    const current = this.selectedCase();
    if (!current || this.noteForm.invalid || this.saving()) {
      this.noteForm.markAllAsTouched();
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.addSupportCaseNote(
        current.caseId,
        this.noteForm.controls.note.value,
        crypto.randomUUID(),
      );
      this.noteForm.controls.note.reset('');
      this.message.set('Private note added.');
      await this.refreshSelectedCase(current.caseId);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async loadMoreNotes(): Promise<void> {
    const current = this.selectedCase();
    if (!current?.nextNotesCursor || this.loadingCase()) return;
    this.loadingCase.set(true);
    this.error.set('');
    try {
      const page = await this.service.listSupportCaseNotes(current.caseId, current.nextNotesCursor);
      this.selectedCase.set({
        ...current,
        notes: [...current.notes, ...page.items],
        nextNotesCursor: page.nextCursor,
      });
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loadingCase.set(false);
    }
  }

  nextStatus(item: SupportCase): SupportCaseStatus | null {
    if (item.status === 'submitted') return 'in_progress';
    if (item.status === 'in_progress') return 'resolved';
    if (item.status === 'resolved') return 'closed';
    return null;
  }

  label(status: SupportCaseStatus): string {
    return status.replaceAll('_', ' ');
  }

  private async loadCases(more: boolean): Promise<void> {
    try {
      const page = await this.service.listSupportCases(
        more ? this.nextCursor() : null,
        this.filterStatus() || undefined,
      );
      this.cases.set(more ? [...this.cases(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    }
  }

  async loadMetrics(): Promise<void> {
    this.loadingMetrics.set(true);
    this.metricsError.set('');
    try {
      this.metrics.set(await this.service.getSupportCaseMetrics());
    } catch (error) {
      this.metricsError.set(this.service.errorMessage(error));
    } finally {
      this.loadingMetrics.set(false);
    }
  }

  private async refreshSelectedCase(caseId: string): Promise<void> {
    const item = await this.service.getSupportCase(caseId);
    this.selectedCase.set(item);
    this.assignmentForm.patchValue({ assigneeUid: item.assignedTo ?? this.currentStaffUid });
    await this.loadCases(false);
  }
}
