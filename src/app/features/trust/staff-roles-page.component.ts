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
  styles: `
    :host { display: block; min-height: 80vh; background: var(--openstay-cream); }
    .page { width: min(100%, 980px); margin: auto; padding: clamp(26px, 5vw, 54px) 16px 76px; }
    .panel, .entry, .state { padding: clamp(20px, 4vw, 30px); border: 1px solid var(--openstay-border); border-radius: var(--openstay-card-radius); background: var(--openstay-warm-white); box-shadow: var(--openstay-soft-shadow); }
    .eyebrow { color: var(--openstay-forest); font-size: 12px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; }
    h1 { margin: 10px 0; font-size: clamp(32px, 6vw, 48px); line-height: 1.05; }
    .intro, .muted { color: var(--openstay-muted); line-height: 1.65; }
    .list { display: grid; gap: 10px; margin: 18px 0; }
    .entry { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; padding: 16px 20px; box-shadow: none; }
    .entry button, button, a[mat-button] { min-height: 44px; border-radius: 999px; }
    form { display: grid; gap: 12px; margin-top: 20px; }
    mat-form-field { width: 100%; }
    .primary { background: var(--openstay-forest); color: #fff; }
    .error { color: #a4262c; }
  `,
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
