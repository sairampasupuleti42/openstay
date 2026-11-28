import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { RouterLink } from '@angular/router';
import { TrustSafetyAccess } from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

type StaffRole = Exclude<TrustSafetyAccess['role'], null>;

@Component({
  selector: 'app-staff-roles-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './staff-roles-page.component.html',
  styleUrl: './staff-roles-page.component.scss',
})
export class StaffRolesPageComponent implements OnInit {
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly loading = signal(true);
  readonly saving = signal(false);
  readonly confirming = signal(false);
  readonly error = signal('');
  readonly message = signal('');
  readonly staff = signal<{ uid: string; role: StaffRole; assignedAt: string | null }[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly form = this.formBuilder.group({
    targetUid: this.formBuilder.control('', [Validators.required, Validators.maxLength(128)]),
    role: this.formBuilder.control<StaffRole | 'NONE'>('MODERATOR', Validators.required),
    reason: this.formBuilder.control('', [Validators.required, Validators.maxLength(500)]),
  });
  readonly roles: { value: StaffRole | 'NONE'; label: string }[] = [
    { value: 'SUPER_ADMIN', label: 'Super administrator' },
    { value: 'MODERATOR', label: 'Moderator' },
    { value: 'SUPPORT', label: 'Support' },
    { value: 'APPEALS_REVIEWER', label: 'Appeals reviewer' },
    { value: 'NONE', label: 'Revoke staff role' },
  ];

  ngOnInit(): void {
    void this.load();
  }

  async load(more = false): Promise<void> {
    this.loading.set(true);
    this.error.set('');
    try {
      const page = await this.service.listStaffRoles(more ? this.nextCursor() : null);
      this.staff.set(more ? [...this.staff(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  selectStaff(member: { uid: string; role: StaffRole }): void {
    this.form.patchValue({ targetUid: member.uid, role: member.role, reason: '' });
    this.confirming.set(false);
  }

  async submit(): Promise<void> {
    if (this.form.invalid || this.saving()) {
      this.form.markAllAsTouched();
      return;
    }
    if (!this.confirming()) {
      this.confirming.set(true);
      return;
    }
    const { targetUid, role, reason } = this.form.getRawValue();
    this.saving.set(true);
    this.error.set('');
    this.message.set('');
    try {
      const result = await this.service.setStaffRole({
        targetUid,
        role: role === 'NONE' ? null : role,
        reason,
        idempotencyKey: crypto.randomUUID(),
      });
      this.message.set(result.changed ? 'Staff role updated and audited.' : 'No staff role change was needed.');
      this.confirming.set(false);
      this.form.reset({ targetUid: '', role: 'MODERATOR', reason: '' });
      await this.load();
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.saving.set(false);
    }
  }
}
