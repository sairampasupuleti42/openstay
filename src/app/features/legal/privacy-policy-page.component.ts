import { ChangeDetectionStrategy, Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-privacy-policy-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, MatButtonModule, MatIconModule],
  template: `
    <div class="legal-page-container">
      <nav class="breadcrumb-nav" aria-label="Breadcrumb">
        <a routerLink="/" title="Return to Home" aria-label="Return to Home">Home</a>
        <span aria-hidden="true" class="breadcrumb-separator">/</span>
        <span aria-current="page">Privacy Policy</span>
      </nav>

      <header class="legal-header">
        <h1 class="legal-title">Privacy Policy</h1>
        <p class="legal-subtitle">Effective Date: November 29, 2026 · Version 1.2</p>
      </header>

      <article class="legal-content">
        <section class="legal-section">
          <h2>1. Our Privacy Philosophy</h2>
          <p>
            At Openstay, we believe that travel is rooted in human connection, trust, and mutual respect.
            We treat your personal data with the same care and hospitality that our community extends to every traveler.
            We do not sell personal data to third parties, and we collect only what is necessary to connect travelers with hosts safely.
          </p>
        </section>

        <section class="legal-section">
          <h2>2. Information We Collect</h2>
          <ul>
            <li><strong>Account & Profile:</strong> Display name, profile description, and spoken languages you choose to share.</li>
            <li><strong>Communications & Requests:</strong> Messages sent between guests and hosts regarding stays, scheduling, and community questions.</li>
            <li><strong>Host Listings:</strong> Location data (neighborhood/city level), guest capacity, amenities, and house rules.</li>
            <li><strong>Device & Preferences:</strong> Browser preferences such as selected language and dark/light visual theme, saved locally on your device.</li>
          </ul>
        </section>

        <section class="legal-section">
          <h2>3. How We Use Information</h2>
          <p>
            Information collected is strictly used to facilitate stays, safeguard member trust, prevent abuse, and provide the Openstay Guide travel assistant.
          </p>
        </section>

        <section class="legal-section">
          <h2>4. Your Rights & Data Control</h2>
          <p>
            You retain full control over your profile and hosting status. You can update or delete your profile information, manage listing visibility, or withdraw participation consent at any time via your dashboard.
          </p>
        </section>

        <section class="legal-section">
          <h2>5. Contacting Us</h2>
          <p>
            If you have questions about our privacy practices, please contact our trust and privacy team at
            <a href="mailto:privacy@openstay.org" class="legal-link" title="Contact Openstay Privacy Team" aria-label="Email Openstay Privacy Team">privacy&#64;openstay.org</a>.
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
    .legal-link {
      color: var(--openstay-text-accent, #3d580d);
      font-weight: 600;
      text-decoration: underline;
    }
    .legal-footer {
      margin-top: 40px;
      padding-top: 24px;
      border-top: 1px solid var(--openstay-border, rgba(35, 48, 4, 0.14));
    }
  `]
})
export class PrivacyPolicyPageComponent {}
