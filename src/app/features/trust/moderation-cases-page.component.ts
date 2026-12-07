import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import {
  RestrictionScope,
  TrustSafetyAccess,
  TrustSafetyCase,
  TrustSafetyCaseSummary,
} from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

const RESTRICTION_LEVELS = [1, 2, 3, 4, 5] as const;

@Component({
  selector: 'app-moderation-cases-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './moderation-cases-page.component.html',
  styleUrl: './moderation-cases-page.component.scss',
})
export class ModerationCasesPageComponent implements OnInit {
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly loading = signal(true);
  readonly loadingCase = signal(false);
  readonly saving = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly confirmRestriction = signal(false);
  readonly confirmRevokeId = signal('');
  readonly confirmClose = signal(false);
  readonly confirmingLegalHold = signal(false);
  readonly access = signal<TrustSafetyAccess | null>(null);
  readonly cases = signal<TrustSafetyCaseSummary[]>([]);
  readonly selectedCase = signal<TrustSafetyCase | null>(null);
  readonly nextCursor = signal<string | null>(null);
  readonly filterStatus = signal('');
  readonly form = this.formBuilder.group({
    note: this.formBuilder.control('', [Validators.required, Validators.maxLength(4000)]),
    resolution: this.formBuilder.control<'substantiated' | 'unsubstantiated'>('substantiated'),
    scope: this.formBuilder.control<RestrictionScope>('HOSTING'),
    level: this.formBuilder.control('2'),
    actionReason: this.formBuilder.control('', [Validators.required, Validators.maxLength(2000)]),
  });
  readonly revokeForm = this.formBuilder.group({
    reason: this.formBuilder.control('', [Validators.required, Validators.maxLength(2000)]),
  });
  readonly legalHoldForm = this.formBuilder.group({
    reason: this.formBuilder.control('', [Validators.required, Validators.maxLength(1000)]),
  });
  readonly contentActionForm = this.formBuilder.group({
    reason: this.formBuilder.control('', [Validators.required, Validators.maxLength(2000)]),
  });
  readonly restrictionScopes: { value: RestrictionScope; label: string }[] = [
    { value: 'HOSTING', label: 'Hosting' },
    { value: 'MESSAGING', label: 'Messaging' },
    { value: 'DISCOVERY', label: 'Member discovery' },
    { value: 'FULL_ACCOUNT', label: 'Full account' },
  ];

  ngOnInit(): void {
    void this.load();
  }

  async load(more = false): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      if (!more) this.access.set(await this.service.getStaffAccess());
      const page = await this.service.listCases(more ? this.nextCursor() : null, this.filterStatus() || undefined);
      this.cases.set(more ? [...this.cases(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async setFilter(status: string): Promise<void> {
    this.filterStatus.set(status);
    this.nextCursor.set(null);
    this.selectedCase.set(null);
    await this.load();
  }

  async openCase(caseId: string): Promise<void> {
    this.loadingCase.set(true);
    this.error.set('');
    this.confirmRestriction.set(false);
    this.confirmRevokeId.set('');
    this.confirmClose.set(false);
    this.confirmingLegalHold.set(false);
    try {
      this.selectedCase.set(await this.service.getCase(caseId));
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loadingCase.set(false);
    }
  }

  async updateStatus(status: 'investigating' | 'resolved' | 'closed'): Promise<void> {
    const current = this.selectedCase();
    if (!current || !this.access()?.canManageCases || this.saving()) return;
    if (status === 'closed' && !this.confirmClose()) {
      this.confirmClose.set(true);
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.updateCase({
        caseId: current.caseId,
        status,
        ...(status === 'closed' ? { resolution: this.form.controls.resolution.value } : {}),
      });
      this.message.set(`Case updated to ${status.replace('_', ' ')}.`);
      this.confirmClose.set(false);
      await this.openCase(current.caseId);
      await this.load();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async addNote(): Promise<void> {
    const current = this.selectedCase();
    const note = this.form.controls.note.value;
    if (!current || !this.access()?.canManageCases || this.form.controls.note.invalid || this.saving()) {
      this.form.controls.note.markAsTouched();
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.addCaseNote(current.caseId, note);
      this.form.controls.note.reset('');
      this.message.set('Private case note added.');
      await this.openCase(current.caseId);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async applyRestriction(): Promise<void> {
    const current = this.selectedCase();
    const { scope, level, actionReason } = this.form.getRawValue();
    if (!current?.targetUid || !this.access()?.canManageCases || this.form.controls.actionReason.invalid || this.saving()) {
      this.form.controls.actionReason.markAsTouched();
      return;
    }
    if (!this.confirmRestriction()) {
      this.confirmRestriction.set(true);
      return;
    }
    const selectedLevel = RESTRICTION_LEVELS.find((candidate) => candidate === Number(level));
    if (!selectedLevel) {
      this.error.set('Select a valid moderation level.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.applyRestriction({
        targetUid: current.targetUid,
        scope,
        level: selectedLevel,
        reason: actionReason,
        caseId: current.caseId,
        idempotencyKey: crypto.randomUUID(),
      });
      this.confirmRestriction.set(false);
      this.form.controls.actionReason.reset('');
      this.message.set('Moderation action recorded and restriction updated.');
      await this.openCase(current.caseId);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async revokeRestriction(restriction: NonNullable<TrustSafetyCase['restrictions']>[number]): Promise<void> {
    const current = this.selectedCase();
    if (!current?.targetUid || !this.access()?.canManageCases || this.saving()) return;
    if (this.revokeForm.controls.reason.invalid) {
      this.revokeForm.controls.reason.markAsTouched();
      this.error.set('Enter a reason before revoking a restriction.');
      return;
    }
    if (this.confirmRevokeId() !== restriction.restrictionId) {
      this.confirmRevokeId.set(restriction.restrictionId);
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.revokeRestriction({
        targetUid: current.targetUid,
        scope: restriction.scope,
        restrictionId: restriction.restrictionId,
        reason: this.revokeForm.controls.reason.value,
        caseId: current.caseId,
        idempotencyKey: crypto.randomUUID(),
      });
      this.confirmRevokeId.set('');
      this.revokeForm.controls.reason.reset('');
      this.message.set('Restriction revoked and the action was recorded.');
      await this.openCase(current.caseId);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async updateLegalHold(): Promise<void> {
    const current = this.selectedCase();
    if (!current || this.access()?.role !== 'SUPER_ADMIN' || this.saving()) return;
    if (this.legalHoldForm.controls.reason.invalid) {
      this.legalHoldForm.controls.reason.markAsTouched();
      this.error.set('Enter a reason for changing the legal hold.');
      return;
    }
    if (!this.confirmingLegalHold()) {
      this.confirmingLegalHold.set(true);
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.setCaseLegalHold({
        caseId: current.caseId,
        held: current.legalHold !== true,
        reason: this.legalHoldForm.controls.reason.value,
        idempotencyKey: crypto.randomUUID(),
      });
      this.confirmingLegalHold.set(false);
      this.legalHoldForm.controls.reason.reset('');
      this.message.set(current.legalHold
        ? 'Legal hold released. Retention rules still apply.'
        : 'Legal hold applied. Retention cleanup will preserve this case and related records.');
      await this.openCase(current.caseId);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async moderateCommunityContent(): Promise<void> {
    const current = this.selectedCase();
    const content = current?.communityContent;
    if (!current || !content || !this.access()?.canManageCases || this.saving()) return;
    const action = content.status === 'moderation_removed' ? 'restore' : 'remove';
    if (this.contentActionForm.controls.reason.invalid) {
      this.contentActionForm.controls.reason.markAsTouched();
      this.error.set('Enter a reason for this content action.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.moderateCommunityContent({
        caseId: current.caseId,
        action,
        reason: this.contentActionForm.controls.reason.value,
        idempotencyKey: crypto.randomUUID(),
      });
      this.contentActionForm.controls.reason.reset('');
      this.message.set(action === 'remove'
        ? 'Community content removed and the author notified.'
        : 'Community content restored and the author notified.');
      await this.openCase(current.caseId);
      await this.load();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }

  async moderateStayReview(): Promise<void> {
    const current = this.selectedCase();
    const review = current?.stayReview;
    if (!current || !review || !this.access()?.canManageCases || this.saving()) return;
    const action = review.status === 'moderation_hidden' ? 'restore' : 'hide';
    if (this.contentActionForm.controls.reason.invalid) {
      this.contentActionForm.controls.reason.markAsTouched();
      this.error.set('Enter a reason for this review action.');
      return;
    }
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      await this.service.moderateStayReview({
        caseId: current.caseId,
        action,
        reason: this.contentActionForm.controls.reason.value,
        idempotencyKey: crypto.randomUUID(),
      });
      this.contentActionForm.controls.reason.reset('');
      this.message.set(action === 'hide'
        ? 'Stay review hidden from public view and the author notified.'
        : 'Stay review restored to public view and the author notified.');
      await this.openCase(current.caseId);
      await this.load();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
