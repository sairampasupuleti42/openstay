import { TestBed } from '@angular/core/testing';
import { FirebaseApp } from '@angular/fire/app';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AuthService } from '../auth/auth.service';
import { DataExportService } from './data-export.service';

const mocks = vi.hoisted(() => ({ getFunctions: vi.fn(), httpsCallable: vi.fn(), connectFunctionsEmulator: vi.fn() }));
vi.mock('firebase/functions', async (original) => ({
  ...await original<typeof import('firebase/functions')>(),
  ...mocks,
}));

describe('DataExportService', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('assembles more than 20 MiB in chunks and retries the same page without duplicates', async () => {
    const body = 'x'.repeat(200_000);
    let failed = false;
    const call = vi.fn(async ({ category, cursor }: { category: string; cursor: string | null }) => {
      if (category !== 'posts') return { data: { items: [], nextCursor: null } };
      if (!failed) {
        failed = true;
        throw { code: 'functions/unavailable' };
      }
      const index = cursor === null ? 0 : Number(cursor);
      return { data: { items: [{ id: index, body }], nextCursor: index < 109 ? String(index + 1) : null } };
    });
    mocks.getFunctions.mockReturnValue({});
    mocks.httpsCallable.mockReturnValue(call);
    const auth = {
      currentUser: { uid: 'member' },
      requireCurrentUser: vi.fn().mockResolvedValue({ uid: 'member' }),
    };
    TestBed.configureTestingModule({
      providers: [DataExportService, { provide: FirebaseApp, useValue: {} },
        { provide: AuthService, useValue: auth }],
    });
    const service = TestBed.inject(DataExportService);
    let parts: BlobPart[] = [];
    vi.stubGlobal('Blob', class {
      constructor(value: BlobPart[]) { parts = value; }
    });
    const NativeURL = URL;
    vi.stubGlobal('URL', class extends NativeURL {
      static override createObjectURL = vi.fn(() => 'blob:export');
      static override revokeObjectURL = vi.fn();
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    await service.download(() => {});
    const json = parts.join('');
    expect(json.length).toBeGreaterThan(20 * 1024 * 1024);
    const result = JSON.parse(json);
    expect(result.sections.posts).toHaveLength(110);
    expect(result.sections.posts.map((item: { id: number }) => item.id))
      .toEqual(Array.from({ length: 110 }, (_, index) => index));
    expect(call.mock.calls.filter(([input]) => input.category === 'posts' && input.cursor === null)).toHaveLength(2);
    expect(auth.requireCurrentUser).toHaveBeenCalled();
  });
});
