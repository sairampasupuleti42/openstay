import { Injectable, inject } from '@angular/core';
import { FirebaseApp } from '@angular/fire/app';
import { AuthService } from '../auth/auth.service';
import { environment } from '../../../environments/environment';

const categories = ['account', 'posts', 'comments', 'reactions', 'follows', 'notifications', 'listings', 'travel', 'hosting', 'reviews', 'conversations', 'messages'] as const;
type Category = typeof categories[number];
interface ExportPage {
  items: Record<string, unknown>[];
  nextCursor: string | null;
}

@Injectable({ providedIn: 'root' })
export class DataExportService {
  private readonly app = inject(FirebaseApp);
  private readonly auth = inject(AuthService);
  private functions?: ReturnType<typeof import('firebase/functions').getFunctions>;

  async download(progress: (category: string) => void): Promise<void> {
    const user = await this.auth.requireCurrentUser();
    const uid = user.uid;
    const sdk = await import('firebase/functions');
    if (!this.functions) {
      this.functions = sdk.getFunctions(this.app, 'us-central1');
      if (environment.useEmulators) sdk.connectFunctionsEmulator(this.functions, '127.0.0.1', 5001);
    }
    const call = sdk.httpsCallable<{ category: Category; cursor: string | null }, ExportPage>(
      this.functions, 'getMyDataExportPage',
    );
    const readPage = async (category: Category, cursor: string | null): Promise<ExportPage> => {
      for (let attempt = 0; ; attempt++) {
        await this.auth.requireCurrentUser();
        if (this.auth.currentUser?.uid !== uid) throw new Error('Your account changed. Start the export again.');
        try {
          const page = (await call({ category, cursor })).data;
          if (this.auth.currentUser?.uid !== uid) throw new Error('Your account changed. Start the export again.');
          return page;
        } catch (error) {
          const code = error && typeof error === 'object' && 'code' in error ? error.code : null;
          if (attempt >= 2 || (code !== 'functions/unavailable' && code !== 'functions/deadline-exceeded')) throw error;
          await new Promise<void>((resolve) => setTimeout(resolve, 300 * (attempt + 1)));
        }
      }
    };
    const chunks: BlobPart[] = ['{"schema":"openstay.member-data-export","version":1,"sections":{'];
    let firstSection = true;
    for (const category of categories) {
      progress(category);
      chunks.push(`${firstSection ? '' : ','}${JSON.stringify(category)}:[`);
      firstSection = false;
      let firstItem = true;
      let cursor: string | null = null;
      do {
        const page: ExportPage = await readPage(category, cursor);
        for (const item of page.items) {
          chunks.push(`${firstItem ? '' : ','}${JSON.stringify(item)}`);
          firstItem = false;
        }
        if (cursor && cursor === page.nextCursor) throw new Error('The export could not be paginated.');
        cursor = page.nextCursor;
      } while (cursor);
      chunks.push(']');
    }
    if (this.auth.currentUser?.uid !== uid) throw new Error('Your account changed. Start the export again.');
    chunks.push(`},"generatedAt":${JSON.stringify(new Date().toISOString())}}`);
    const blob = new Blob(chunks, { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    try {
      const link = document.createElement('a');
      link.href = url;
      link.download = 'openstay-personal-data.json';
      link.click();
    } finally {
      setTimeout(() => URL.revokeObjectURL(url), 60_000);
    }
  }
}
