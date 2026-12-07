import { HttpBackend } from '@angular/common/http';
import { MultiTranslateHttpLoader } from 'ngx-translate-multi-http-loader';

export const TRANSLATION_ASSET_PREFIX = '/assets/i18n/';

export function createTranslationLoader(backend: HttpBackend): MultiTranslateHttpLoader {
  return new MultiTranslateHttpLoader(backend, [
    { prefix: TRANSLATION_ASSET_PREFIX, suffix: '.json' },
  ]);
}
