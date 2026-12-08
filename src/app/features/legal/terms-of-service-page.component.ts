import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-terms-of-service-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule],
  template: `
    <div class="legal-page-container">
      <nav class="breadcrumb-nav" aria-label="Breadcrumb">
        <a routerLink="/" title="Return to Home" aria-label="Return to Home">Home</a>
        <span aria-hidden="true" class="breadcrumb-separator">/</span>
        <span aria-current="page">Terms of Service</span>
      </nav>

      <header class="legal-header">
        <h1 class="legal-title">Terms of Service & Participation</h1>
        <p class="legal-subtitle">Effective Date: November 29, 2026 · Version 2026.1</p>
      </header>

      <article class="legal-content">
        <section class="legal-section">
          <h2>1. Community Principles</h2>
          <p>
            Openstay is a community-driven hospitality exchange platform. We welcome travelers and local hosts who value authentic connections, mutual respect, and cultural sharing. Participation is completely voluntary and free of charge.
          </p>
        </section>

        <section class="legal-section">
          <h2>2. Host Participation & Voluntary Hosting</h2>
          <p>
            Hosting on Openstay is voluntary. Hosts have complete autonomy to accept or decline hosting requests based on their schedule and house rules. No monetary transaction is required or permitted for hosting stays.
          </p>
        </section>

        <section class="legal-section" id="conduct">
          <h2>3. Traveler Code of Conduct</h2>
          <ul>
            <li>Treat hosts, their homes, and neighborhoods with care and respect.</li>
            <li>Adhere to agreed-upon arrival, departure, and house guidelines.</li>
            <li>Communicate openly and promptly through the Openstay messaging system.</li>
          </ul>
        </section>

        <section class="legal-section">
          <h2>4. Safety & Trust</h2>
          <p>
            Safety and mutual trust are fundamental. Members can report policy violations or block abusive members at any time. Our trust and safety team reviews reports impartially and promptly.
          </p>
        </section>

        <section class="legal-section">
          <h2>5. Disclaimers & Limitations</h2>
          <p>
            Openstay facilitates member discovery and communication. Members are encouraged to communicate thoroughly before confirming stays.
          </p>
        </section>
      </article>

      <footer class="legal-footer">
        <a mat-stroked-button routerLink="/" title="Return to Openstay Homepage" aria-label="Return to Openstay Homepage">
          <mat-icon aria-hidden="true">arrow_back</mat-icon>
          <span>Back to Home</span>
        </a>
      </footer>
    </div>
  `,
  styles: [`
    .legal-page-container {
      max-width: 820px;
      margin: 0 auto;
      padding: 32px 24px 64px;
      color: var(--openstay-charcoal, #1d2807);
    }
    .breadcrumb-nav {
      display: flex;
      align-items: center;
      gap: 8px;
      margin-bottom: 24px;
      font-size: 14px;
      color: var(--openstay-muted, #4b5a2f);
    }
    .breadcrumb-nav a {
      color: var(--openstay-text-accent, #3d580d);
      text-decoration: none;
      font-weight: 500;
    }
    .breadcrumb-nav a:hover {
      text-decoration: underline;
    }
    .breadcrumb-separator {
      color: var(--openstay-border, rgba(35, 48, 4, 0.14));
    }
    .legal-header {
      margin-bottom: 32px;
      padding-bottom: 20px;
      border-bottom: 1px solid var(--openstay-border, rgba(35, 48, 4, 0.14));
    }
    .legal-title {
      margin: 0 0 8px;
      font-size: 32px;
      font-weight: 800;
      color: var(--openstay-text-accent, #3d580d);
    }
    .legal-subtitle {
      margin: 0;
      font-size: 15px;
      color: var(--openstay-muted, #4b5a2f);
    }
    .legal-content {
      line-height: 1.7;
      font-size: 16px;
    }
    .legal-section {
      margin-bottom: 28px;
    }
    .legal-section h2 {
      margin: 0 0 12px;
      font-size: 20px;
      font-weight: 700;
      color: var(--openstay-text-accent, #3d580d);
    }
    .legal-section p {
      margin: 0 0 12px;
      color: var(--openstay-charcoal, #1d2807);
    }
    .legal-section ul {
      margin: 8px 0 12px;
      padding-left: 24px;
    }
    .legal-section li {
      margin-bottom: 8px;
    }
    .legal-footer {
      margin-top: 40px;
      padding-top: 24px;
      border-top: 1px solid var(--openstay-border, rgba(35, 48, 4, 0.14));
    }
  `]
})
export class TermsOfServicePageComponent {}
