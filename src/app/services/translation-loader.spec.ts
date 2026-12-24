import {
  HttpBackend,
  HttpEvent,
  HttpRequest,
  HttpResponse,
} from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { TranslateLoader } from '@ngx-translate/core';
import { firstValueFrom, of } from 'rxjs';
import { describe, expect, it } from 'vitest';
import { provideApplicationTranslationLoader } from './translation-loader';

describe('application translation loader', () => {
  it('requests locale files from the app root so nested routes resolve them', async () => {
    const requests: HttpRequest<unknown>[] = [];
    const backend: HttpBackend = {
      handle: (request: HttpRequest<unknown>) => {
        requests.push(request);
        return of(new HttpResponse({ body: { NAV: { HOME: 'Home' } } }));
      },
    };

    TestBed.configureTestingModule({
      providers: [
        provideApplicationTranslationLoader(),
        { provide: HttpBackend, useValue: backend },
      ],
    });

    await firstValueFrom(TestBed.inject(TranslateLoader).getTranslation('en'));

    expect(requests.map((request) => request.url)).toEqual(['/assets/i18n/en.json']);
    expect(new URL(requests[0].url, 'https://openstay.example/community/feed').pathname)
      .toBe('/assets/i18n/en.json');
  });
});
