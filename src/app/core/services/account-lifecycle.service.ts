import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { environment } from '../../../environments/environment';
import { backendErrorMessage } from '../errors/backend-error-message';
import { AccountLifecycle } from '../models/account-lifecycle.model';

@Injectable({ providedIn: 'root' })
export class AccountLifecycleService {
  private readonly app = inject(FirebaseApp);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  get(): Promise<AccountLifecycle> {
    return this.call<undefined, AccountLifecycle>('getMyAccountLifecycle');
  }

  async deactivate(): Promise<void> {
    await this.call<undefined, { status: string }>('deactivateMyAccount');
  }

  async reactivate(): Promise<void> {
    await this.call<undefined, { status: string }>('reactivateMyAccount');
  }

  async requestDeletion(confirmation: string): Promise<void> {
    await this.call<{ confirmation: string }, { status: string }>(
      'requestMyAccountDeletion',
      { confirmation },
    );
  }

  async cancelDeletion(requestId: string): Promise<void> {
    await this.call<{ requestId: string }, { status: string }>(
      'cancelMyAccountDeletion',
      { requestId },
    );
  }

  errorMessage(error: unknown): string {
    return backendErrorMessage(error);
  }

  private async call<Input, Output>(name: string, data?: Input): Promise<Output> {
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      this.functions = sdk.getFunctions(this.app, 'us-central1');
      if (environment.useEmulators) sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
    }
    return (await sdk.httpsCallable<Input | undefined, Output>(this.functions, name)(data)).data;
  }
}
