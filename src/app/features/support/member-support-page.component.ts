import { Component, OnInit, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { RouterLink } from '@angular/router';
import { MemberSupportRequest } from '../../core/models/trust-safety.model';
import { TrustSafetyService } from '../../core/services/trust-safety.service';

@Component({
  selector: 'app-member-support-page',
  imports: [
    DatePipe,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    ReactiveFormsModule,
    RouterLink,
  ],
  templateUrl: './member-support-page.component.html',
  styleUrl: './member-support-page.component.scss',
})
export class MemberSupportPageComponent implements OnInit {
  private readonly service = inject(TrustSafetyService);
  private readonly formBuilder = inject(FormBuilder).nonNullable;
  readonly loading = signal(false);
  readonly submitting = signal(false);
  readonly error = signal('');
  readonly submitError = signal('');
  readonly success = signal('');
  readonly requests = signal<MemberSupportRequest[]>([]);
  readonly nextCursor = signal<string | null>(null);
  readonly form = this.formBuilder.group({
    message: this.formBuilder.control('', [
      Validators.required,
      Validators.maxLength(4000),
    ]),
  });

  ngOnInit(): void {
    void this.load();
  }

  async load(more = false): Promise<void> {
    if (this.loading() || (more && !this.nextCursor())) return;
    this.loading.set(true);
    this.error.set('');
    try {
      const page = await this.service.listSupportRequests(more ? this.nextCursor() : null);
      this.requests.set(more ? [...this.requests(), ...page.items] : page.items);
      this.nextCursor.set(page.nextCursor);
    } catch (error) {
      this.error.set(this.service.errorMessage(error));
    } finally {
      this.loading.set(false);
    }
  }

  async submit(): Promise<void> {
    if (this.form.invalid || this.submitting()) {
      this.form.markAllAsTouched();
      return;
    }
    this.submitting.set(true);
    this.submitError.set('');
    this.success.set('');
    try {
      await this.service.submitSupportRequest({
        message: this.form.controls.message.value,
        idempotencyKey: crypto.randomUUID(),
      });
      this.form.controls.message.reset('');
      this.success.set('Your request was submitted. Current status: submitted.');
      await this.load();
    } catch (error) {
      this.submitError.set(this.service.errorMessage(error));
    } finally {
      this.submitting.set(false);
    }
  }
}
