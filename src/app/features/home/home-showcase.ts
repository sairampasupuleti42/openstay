import { ChangeDetectionStrategy, Component, output, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-home-showcase',
  imports: [MatIconModule],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <section class="showcase-section" aria-labelledby="showcase-heading">
      <div class="showcase-split">
        <div class="showcase-copy">
          <p class="eyebrow">Host-first hospitality</p>
          <h2 id="showcase-heading" class="editorial-heading">Why travelers choose Openstay homes</h2>
          <span class="accent-rule" aria-hidden="true"></span>
          <p class="section-subtitle">
            Every stay starts with a personal introduction rather than an instant transaction—giving hosts and travelers space to align on routines, local trails, and mutual respect.
          </p>

          <ul class="showcase-list">
            <li>
              <mat-icon aria-hidden="true">verified_user</mat-icon>
              <div>
                <strong>Direct host review</strong>
                <span>Requests are confirmed personally by hosts with clear capacity and house expectations.</span>
              </div>
            </li>
            <li>
              <mat-icon aria-hidden="true">home_pin</mat-icon>
              <div>
                <strong>Neighborhoods beyond resorts</strong>
                <span>Discover valley farmhouses, timber cabins, and coastal terraces shared by locals.</span>
              </div>
            </li>
            <li>
              <mat-icon aria-hidden="true">forum</mat-icon>
              <div>
                <strong>Shared rhythms &amp; cultural exchange</strong>
                <span>Connect safely through built-in stay messaging once your request is accepted.</span>
              </div>
            </li>
          </ul>

          <button type="button" class="showcase-cta" (click)="browseRequested.emit()">
            <span>Browse open stays</span>
            <mat-icon aria-hidden="true">arrow_forward</mat-icon>
          </button>
        </div>

        <div class="showcase-media-grid">
          <figure class="showcase-figure" [class.media-fallback]="coastalFailed()">
            @if (!coastalFailed()) {
              <img
                src="/assets/images/nature_coastal_cliffs_1796131847109.jpg"
                alt="Limestone coastal cliffs glowing in late afternoon sun above turquoise sea"
                referrerpolicy="no-referrer"
                loading="lazy"
                (error)="coastalFailed.set(true)"
              />
            } @else {
              <div class="fallback-content">
                <mat-icon aria-hidden="true">beach_access</mat-icon>
                <span>Coastal Stays</span>
              </div>
            }
            <figcaption>Algarve &amp; Atlantic cliffs · Host-guided walks</figcaption>
          </figure>
          <figure class="showcase-figure" [class.media-fallback]="bambooFailed()">
            @if (!bambooFailed()) {
              <img
                src="/assets/images/nature_bamboo_forest_1796131847754.jpg"
                alt="Quiet Kyoto bamboo forest path beside a traditional wooden pavilion"
                referrerpolicy="no-referrer"
                loading="lazy"
                (error)="bambooFailed.set(true)"
              />
            } @else {
              <div class="fallback-content">
                <mat-icon aria-hidden="true">forest</mat-icon>
                <span>Woodland Retreats</span>
              </div>
            }
            <figcaption>Kyoto garden pavilions · Morning tea rituals</figcaption>
          </figure>
        </div>
      </div>
    </section>
  `,
  styles: `
    :host { display: block; }
    .showcase-section { padding: clamp(44px, 6vw, 80px) clamp(20px, 6vw, 80px); background: var(--openstay-warm-white); }
    .showcase-split { max-width: 1240px; margin: 0 auto; display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1.08fr); gap: clamp(28px, 5vw, 52px); }
    .eyebrow { margin: 0 0 10px; color: var(--openstay-text-accent); font-size: 12px; font-weight: 700; letter-spacing: .14em; text-transform: uppercase; }
    .editorial-heading { margin: 0; font-family: var(--openstay-font-display); font-size: clamp(32px, 4vw, 46px); font-weight: 600; line-height: 1.1; letter-spacing: -.02em; text-wrap: balance; }
    .accent-rule { display: block; width: 108px; height: 3px; margin: 12px 0; border-radius: 2px; background: var(--openstay-accent); }
    .section-subtitle { margin: 0; color: var(--openstay-muted); font-size: 16px; line-height: 1.6; }
    .showcase-list { display: grid; gap: 14px; margin: 20px 0 0; padding: 0; list-style: none; }
    .showcase-list li { display: grid; grid-template-columns: auto 1fr; gap: 14px; padding-top: 14px; border-top: 1px solid var(--openstay-border); }
    .showcase-list mat-icon { color: var(--openstay-text-accent); margin-top: 2px; }
    .showcase-list strong { display: block; margin-bottom: 3px; font-size: 15px; }
    .showcase-list span { color: var(--openstay-muted); font-size: 14px; line-height: 1.5; }
    .showcase-cta { display: inline-flex; align-items: center; gap: 8px; margin-top: 22px; padding: 12px 22px; border: 0; border-radius: 12px; background: var(--openstay-forest); color: #fff; font-size: 14px; font-weight: 600; cursor: pointer; }
    .showcase-cta:hover { background: var(--openstay-forest-dark); }
    .showcase-media-grid { display: grid; grid-template-columns: 1.15fr .85fr; gap: 16px; }
    .showcase-figure { position: relative; margin: 0; overflow: hidden; border-radius: 20px; min-height: 260px; background: var(--openstay-sage); }
    .showcase-figure img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .showcase-figure figcaption { position: absolute; inset: auto 0 0; padding: 26px 16px 14px; background: linear-gradient(180deg, transparent, rgba(14, 20, 5, .84)); color: #fff; font-size: 13px; font-weight: 600; }
    .media-fallback { display: grid; place-items: center; background: linear-gradient(150deg, var(--openstay-sage), var(--openstay-cream)); }
    .fallback-content { display: flex; flex-direction: column; align-items: center; gap: 8px; color: var(--openstay-text-accent); font-weight: 600; padding: 16px; text-align: center; }
    @media (max-width: 1080px) { .showcase-split { grid-template-columns: 1fr; } }
    @media (max-width: 640px) { .showcase-section { padding: 40px 18px; } .showcase-media-grid { grid-template-columns: 1fr; } }
  `,
})
export class HomeShowcase {
  readonly browseRequested = output<void>();
  readonly coastalFailed = signal(false);
  readonly bambooFailed = signal(false);
}
