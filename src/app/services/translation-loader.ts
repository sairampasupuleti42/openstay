import { provideTranslateHttpLoader } from '@ngx-translate/http-loader';

export const TRANSLATION_ASSET_PREFIX = '/assets/i18n/';

export function provideApplicationTranslationLoader() {
  return provideTranslateHttpLoader({
    prefix: TRANSLATION_ASSET_PREFIX,
    suffix: '.json',
    useHttpBackend: true,
    failOnError: true,
  });
}
