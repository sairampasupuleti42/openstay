import { Injectable } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';

@Injectable({
  providedIn: 'root'
})
export class LanguageService {

  constructor(private translate: TranslateService) { }

  setInitialAppLanguage() {
    this.translate.setFallbackLang('en');
    const browserLang = this.translate.getBrowserLang();
    this.translate.use(browserLang?.match(/en|fr|es|de|it|ar|zh-Hans|ja|kn|ml|ta|te|hi|en-GB|en-IN/) ? browserLang : 'en');
  }

  changeLanguage(language: string) {
    this.translate.use(language);
  }
}
