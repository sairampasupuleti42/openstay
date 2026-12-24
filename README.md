# Openstay

Community-based travel • Local hosting • Cultural exchange

Openstay connects travellers with local hosts for authentic stays, cultural
exchange, and meaningful community experiences.

## Product architecture

The proposed product requirements, MVP scope, system architecture, data model,
API inventory, security approach, milestones, and review checklist are in
[docs/phase-0-architecture.md](docs/phase-0-architecture.md).

Implementation includes host listing management, initial public discovery,
M4.1 hosting requests, M4.2 host decisions and stays, M4.3 messaging and
notifications, and M5.1 mutual stay completion and reviews. The request remains
the authoritative stay record; separate bookings and availability calendars
are not implemented. M5.2 adds participant blocking and private trust-feature
foundations. M5.3 adds private report intake, moderation, appeals, and staff
authorization. Identity verification remains unavailable, and reports are not
an emergency response service. See
[M5.3 trust and safety policy and operations](docs/m5.3-trust-safety-architecture.md)
for the approved report cap and SUPER_ADMIN bootstrap procedure.

## Current implementation

The Angular 22 standalone app uses strict TypeScript, routing, SCSS, Angular
Material, and reusable Openstay design tokens. It includes a responsive starter
screen, production service-worker caching and installable PWA metadata, and a
browser-aware install button with manual installation guidance when a native
prompt is unavailable. The service worker is disabled in development. It also
includes Firebase Authentication with email/password and Google sign-in,
Firestore-backed user profiles, Firebase modular SDK initialization for
Storage and Functions, persistent Firebase Auth state, email-verification and
account-status route guards, and App Check setup for configured non-emulator
environments. Protected destinations are preserved through sign-in and email
verification. Host participation includes opt-in private profiles and consent
history managed by trusted callables. Hosts can create drafts and use trusted
lifecycle actions; public discovery and detail use bounded, screened callable
responses. Direct listing and host-profile document reads are owner-only.
Travellers can submit a request for a published listing, view their request
history, and cancel pending requests. Hosts can view incoming requests and
accept or decline them; acceptance confirms the stay, and either participant
can cancel a confirmed stay. Submitting a request alone does not confirm a
stay. The request remains the stay record. M5.1 completion requires both
participants to confirm after checkout, and reviews are eligible only after
that mutual confirmation.

See [listing and request architecture](docs/listings-and-hosting-requests-architecture.md)
for the implemented behavior, callable contracts, privacy boundaries, and
limitations, and [M5.10 host–traveler experience integration](docs/m5.10-host-traveler-experience-integration.md)
for host profile editing and visibility controls, listing lifecycle UI integration,
authoritative dashboard summaries, unread notification indicators, cache bypass
for request detail reloads, and stale-async concurrency protections. Photo uploads
remain unimplemented. Staff trust-and-safety case management, moderation,
independent appeal review, and support workflows have application routes and
server-side callable authorization; operational staffing and production
configuration remain release prerequisites. See the
[consolidated Phase 6 and M1-M6 release report](docs/phase-6-consolidated-go-gap-report-2026-12-08.md)
for current implementation evidence and unresolved deployment gates.

### Prerequisites

- Node.js 24.x (Angular workspace requirement: `^24.15.0`; Functions deploy runtime is Node 22)
- npm 11.6 or later (npm 11.19.1 verified)
- Java 21 or later for Firebase emulators (Java 25 verified)

### Run in GitHub Codespaces, Google AI Studio, or locally

The GitHub Codespaces dev container and Google AI Studio `.idx` workspace both
provide Node.js 24 and Java 21. Codespaces forwards the Angular and Firebase
emulator ports; AI Studio starts the Angular preview using its assigned
`PORT`. Both workspaces start the app with `npm run dev` (binds to
`0.0.0.0`).

```bash
npm install
npm --prefix functions install
cp .env.example .env
```

Set the required Firebase web app configuration, Firestore database ID, and
reCAPTCHA Enterprise site key in `.env` or the workspace environment.
`FIREBASE_MEASUREMENT_ID` and `GEMINI_API_KEY` are optional for the client;
the Gemini server feature requires `GEMINI_API_KEY`. In Google AI Studio,
configure environment values using **Settings > Secrets**; in Codespaces, use
Codespaces secrets or an ignored local `.env` file. Never commit `.env` or
service-account credentials.

The npm build, test, typecheck, and serve commands generate an ignored Angular
configuration file from `.env` or process environment variables; environment
variables take precedence. Missing required values fail the command.

In one terminal, run the Angular development server (Codespaces forwards port
3000; Google AI Studio supplies its preview port):

```bash
npm run dev
```

### Local command dashboard

Run the local dashboard with:

```bash
npm run web
```

Open the loopback URL printed in the terminal (default:
`http://127.0.0.1:4173`). The page streams command output as it runs and offers
buttons for serving the app, building, tests, predeploy checks, lint/typecheck,
and separate Hosting, Functions, Firestore rules, and Firestore indexes
deployments. Only one command runs at a time. Deploy buttons require a browser
confirmation and target the `open-stay` Firebase project; use them only when
authorized. Running commands can be aborted from the output toolbar; aborting a
production deployment can leave it partially applied.

The dashboard can spawn local npm and Firebase CLI processes, so it deliberately
binds to loopback and is not part of Firebase Hosting. Do not expose it on
`openstay.in` or another public host: it has no production admin-authentication
or remote execution service. A production version would need a separate,
authenticated deployment service. Set `WEB_PORT` to choose another local port.

In another terminal, build the local Hosting and Functions artifacts and start
all configured emulators:

```bash
npm run emulators
```

The emulator script explicitly uses `demo-openstay` so it cannot access
production Firebase resources. The `.firebaserc` aliases point to the
`open-stay` Firebase project.

For isolated local demo data, run `npm run seed:demo` with the Auth and
Firestore emulator ports free. It creates five fictional accounts, listings,
requests, conversations, messages and notifications and exports the emulator
data to `.firebase/demo-seed`. It refuses nonempty emulators and only runs
against the local `demo-openstay` Auth and Firestore emulators. It also refuses
to overwrite an existing demo export. Start the emulators with
`npx firebase emulators:start --project demo-openstay --import .firebase/demo-seed`
to use the export. Demo login emails are `demo1@example.test` through
`demo5@example.test`; their shared **local-only** password is
`Openstay-demo-2026!`. These accounts and consent events are fictional and
must never be used in a live project. Internal lifecycle collections and
subcollections are generated as needed, not forced to five records each.

The `open-stay` project has a registered Web App and a Cloud Firestore database
in `asia-south1`. Firebase web configuration and the reCAPTCHA site key are
embedded in the browser build and are public client identifiers even when
provided through environment variables. Protect the project with Firebase
security rules, App Check and API restrictions; never put service-account
private keys or other secrets in client configuration.

Callable Functions enforce App Check outside the Functions emulator; local
emulator calls are exempt so the emulator suite does not require production
tokens. The client initializes App Check in configured non-emulator
environments, but provider readiness, authorized domains, and Firebase
console-side enforcement for Firestore and Storage have not been verified.
Confirm those controls and the authorized deployment configuration before any
future deployment. Consent changes, including withdrawals,
are limited to ten events per account in any rolling hour; idempotent retries
do not consume quota. Withdrawal can be delayed until a slot opens.
Monitor abuse and establish additional controls before public launch. Analytics
is not initialized until an appropriate consent flow is in place. Production
deployment remains subject to the launch prerequisites below and in the M3.3
implementation record.

### Outstanding M3 and deployment work

- **Content safety:** Screening is heuristic and host confirmation is a
  self-attestation, not proof of review or independent moderation. Implement
  and staff independent moderation and abuse-handling processes before public
  launch; sensitive or harmful text can still evade screening. M5.3 provides
  report intake and resolution workflows, but does not provide an emergency
  response service. Operational activation requires the documented staff
  provisioning and coverage prerequisites.
- **Discovery and future features:** Initial discovery supports exact country
  and city, accommodation type, and minimum guest filters with bounded
  pagination. Acceptance prevents overlapping confirmed stays, but there is
  no availability calendar or date-based discovery. Remaining discovery
  acceptance, including privacy review and cost measurement, belongs to M4.
  M4 feature development may proceed; this is not production deployment
  approval. Photos and availability calendars remain deferred. M5.1 publishes
  anonymous ratings; optional review notes are private to the author. Review
  moderation and dispute resolution remain deferred to later safety work.
  M5.2 blocking prevents future interactions, preserves existing history, and
  does not cancel accepted stays. Verification provider integration remains
  deferred. M5.3 report handling and staff authorization are documented in
  [the M5.3 trust and safety policy](docs/m5.3-trust-safety-architecture.md).
- **Development deployment (2026-11-27):** Hosting, Firestore rules, and index
  definitions were deployed to `open-stay`; the listed composite indexes
  report `READY`. Functions deployment previously failed because required APIs
  could not be enabled without the Blaze billing plan, and Functions were not
  included in the latest deployment. The hosting-request decision UI depends
  on the `decideHostingRequest` callable; verify that the deployed backend
  provides it before using request decisions. After authorized billing
  approval, deploy Functions and verify their availability and compatibility
  with the deployed client and rules.
- **External controls:** Verify App Check and production deployment protections,
  restrict deployment credentials, and complete operational safety and abuse
  readiness before production release. The development deployments above are
  not production approval.

Google sign-in is implemented in the app and uses the configured Firebase
Authentication instance. In the Firebase Console for `open-stay`, enable the
Google provider under **Authentication → Sign-in method** and ensure the
deployed site's domain is listed under **Authentication → Settings →
Authorized domains**. These are Firebase project settings; the app does not
need a service-account key or elevated Firestore permissions for Google sign-in.
Local development continues to use the Auth and Firestore emulators.

### GitHub Actions deployment

The `Deploy to Firebase` workflow runs verification on pushes to `main`
(including merges) or manual dispatch. The live Hosting deployment job is
disabled in source while release is NO-GO; enabling it requires a separately
reviewed change and explicit release authorization. Before considering that
change, configure and independently verify the GitHub `production`
environment with required reviewers, prevent self-review and administrator
bypass, and restrict its deployment branches to `main`. GitHub can
automatically create a missing environment without protection; the environment
name alone does not enforce approval. Add
an Actions secret named `FIREBASE_SERVICE_ACCOUNT_OPENSTAY_A011A` or
`FIREBASE_SERVICE_ACCOUNT_OPENSTAY` containing the Firebase service-account
JSON for the `open-stay` project. The legacy name `FIREBASE_SERVICE_ACCOUNT`
is also accepted. Scope credentials to the protected environment where
possible, verify least privilege independently, and do not commit the JSON key
or expose it in logs. A missing, malformed, or wrong-project secret fails the
local credential-shape check; that check cannot prove the key or permissions
are valid.
Configure GitHub Actions repository or protected `production` environment
variables for
`FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`,
`FIREBASE_FIRESTORE_DATABASE_ID`, `FIREBASE_STORAGE_BUCKET`,
`FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`, and `APP_CHECK_SITE_KEY`.
`FIREBASE_MEASUREMENT_ID` is optional. The project ID must be `open-stay`.
CI uses non-production placeholder values and does not require these variables.
CI verification sets `FIREBASE_CONFIG_TARGET=preview` to reject known
production resources; when re-enabled, the production job sets it to
`production` to validate the expected project and database and reject
recognizable placeholders.
These checks do not prove that custom domains, credentials, App Check or remote
resource permissions are correct. Local commands without a target do not use
these target-specific checks, and `.firebaserc` defaults to `open-stay`; do
not run direct deployment commands without separate authorization. The
`npm run deploy` shortcut deploys Firestore rules/indexes, then Functions, then
Hosting to `open-stay`; run it only with release authorization.

### Verify

```bash
npm run build
npm test -- --watch=false
npm run test:rules
npm run test:storage
npm run test:config
npm run test:hosting
npm --prefix functions run build
```

`npm run test:rules` runs the Firestore security-rule tests against the local
Firestore Emulator. `npm run test:hosting` builds Functions and runs the host
participation, listing lifecycle, discovery, and hosting request suites against
the same emulator. Both use the `demo-openstay` project ID.

### Legacy profile migration utility

The profile migration utility is a separate Admin SDK tool. It scans
`users/{uid}`, `userPrivate/{uid}`, and `usernames/{normalizedUsername}` using
paginated reads. Dry-run is the default and never writes. Reports classify each
record as `SAFE_TO_MIGRATE`, `NEEDS_REVIEW`, or `NO_CHANGE`; only the legacy
`email` and `emailVerified` fields are eligible for automatic removal. All
other inconsistencies are reported for manual review and are never guessed or
rewritten. Logs and reports do not include email addresses, phone numbers,
private preferences, or profile field values.

Run the emulator-backed automated tests with:

```bash
npm run test:migration
```

For an isolated manual dry run, start only the Firestore Emulator with the demo
project ID, then run the utility in another terminal. No project is selected
implicitly:

```bash
firebase emulators:start --only firestore --project demo-openstay
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm run migrate:profiles -- \
  --project-id demo-openstay --report ./profile-migration-report.json
```

To test writes, run the command through the emulator environment and include
`--apply` explicitly:

```bash
firebase emulators:exec --only firestore --project demo-openstay \
  "npm run migrate:profiles -- --project-id demo-openstay --apply --report ./profile-migration-report.json"
```

Both dry-run and apply reject non-`demo-*` project IDs and require a loopback
`FIRESTORE_EMULATOR_HOST`; neither mode can read from a live Firebase project.
The utility also refuses project IDs assigned to `prod` or `production` aliases
in `.firebaserc`. This stage does not provide production execution or an
approval bypass.

Review the JSON report's `summary`, `records[].classification`,
`records[].issues`, and `records[].fieldsToRemove`. Record paths are included
to locate documents, but no profile values are emitted. Review and resolve
`NEEDS_REVIEW` items manually; do not transfer contested usernames, delete
contested reservations, or invent account/verification state. A record needing
review may still have the explicitly approved legacy fields removed; no other
field is changed.

Reports and batch failure details may contain Firestore document IDs or paths.
Treat retained reports as sensitive operational metadata and restrict access.
Report file saving happens after migration batches. If saving the report fails
after successful writes, documents may already have changed even though the
command exits unsuccessfully. Inspect Firestore and investigate the failure
before rerunning the utility.

### Legacy profile inventory (Phase 3.5, Stage G)

The separate inventory utility performs a read-only, paginated inventory of
`users`, `userPrivate`, and `usernames`. It validates the public and private
profile fields and reconciles public usernames with their reservation
documents. It never writes, updates, deletes, creates, batches, transacts, or
repairs Firestore data.

The inventory validates against the current application model, service, and
Firestore rules. Private profiles require `privatePreferences` as a map and
`updatedAt` as a timestamp; username reservations require `uid`, `createdAt`,
and `updatedAt`, all with their canonical types.

Inventory records use these classifications:

- `SAFE_TO_MIGRATE`: only the approved legacy `email` and/or `emailVerified`
  fields are present for removal; no schema or ownership issue was detected.
- `NEEDS_REVIEW`: a schema, username, reservation, ownership, or incomplete-scan
  issue exists. Cross-collection inconsistencies are attached to the relevant
  profile and/or reservation; a missing/orphan result is emitted only when the
  collection required to verify it was completely scanned.
- `NO_CHANGE`: no approved legacy field removal or manual review is indicated.

Run the emulator-backed inventory tests (also included in
`npm run test:migration`) with:

```bash
npm run test:inventory
```

For a manual emulator-only inventory, start Firestore Emulator with the demo
project and set its loopback host explicitly:

```bash
firebase emulators:start --only firestore --project demo-openstay
FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 npm --prefix functions run inventory:profiles -- \
  --project-id demo-openstay --emulator --page-size 400 --max-pages 10000 \
  --report ./legacy-profile-inventory-report.json
```

The JSON report is printed and optionally saved at the requested report path.
Reports contain document IDs/paths where useful for reconciliation and are
sensitive operational metadata; restrict access and retention. They exclude
email addresses, phone numbers, private preferences, document contents, and
credentials. A failed page or pagination bound makes the inventory incomplete
and identifies the affected collection without silently treating its omitted
documents as absent.

The utility does not access a live project unless separately and explicitly
invoked with `--project-id <id> --live-read-only`; that mode requires separate
explicit user approval and is not authorized by this stage. No live inventory
is part of G1–G5. Inventory findings do not approve a migration, Firestore
changes, or deployment of security rules. Stage G does not approve migration
or security-rules deployment.

Stage I preparation for any future production read-only inventory—including
project confirmation, least-privilege IAM, credential controls, backup and
recovery, report handling, approval gates, execution checklist, and risks—is
documented in
[docs/production-inventory-preparation-stage-i.md](docs/production-inventory-preparation-stage-i.md).
The guide is not authorization to connect to production or run the inventory.

Any backup/export for a future migration is a separate operation requiring
separate backup/export approval. The following is an illustrative command
template only, not a current operational instruction or approval to export.
Do not execute it without that separate approval and confirmation of the
source, destination, identity, and retention controls. The commented command
and bracketed placeholders are intentionally non-executable as shown:

```bash
# ILLUSTRATIVE TEMPLATE ONLY — NOT APPROVED; DO NOT EXECUTE.
# gcloud firestore export \
#   [APPROVED_BUCKET_URI/UNIQUE_EXPORT_PREFIX] \
#   --project=[APPROVED_PROJECT_ID]
```

Under a separately approved backup procedure, the project owner must confirm
the project and bucket, export completion, retention/access controls, and
restore procedure. This example does not authorize or direct a production
export; the migration utility itself will not apply to a production project.

Before deploying the new Firestore rules, run a dry-run against the approved
isolated target, inspect the complete JSON report, resolve every
`NEEDS_REVIEW` record, apply only the approved legacy-field removals in a
non-production environment, and run the scan again. Confirm zero missing
reservations and no unresolved schema or ownership conflicts before requesting
the separately approved rules deployment. This utility does not deploy rules.

## Development roadmap

The roadmap below reflects the proposed architecture in
[docs/phase-0-architecture.md](docs/phase-0-architecture.md). Phases are
delivery areas, not approvals to collect sensitive data or launch features;
scope and launch decisions remain subject to product, safety, and legal review.

| Phase                                     | Focus                                                                            | Key outcomes                                                                                                                                                                                                                                                                                                                                                                                          |
| ----------------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 - Product requirements and architecture | Define the product, users, MVP, modules, data model, and technical architecture. | Approve the product boundaries, privacy and safety decisions, architecture, and Phase 1 entry criteria.                                                                                                                                                                                                                                                                                               |
| 1 - Project foundation                    | Angular setup, Firebase configuration, design system, and authentication.        | Establish the Angular application, Firebase environments and emulators, shared design foundations, and account lifecycle with email verification.                                                                                                                                                                                                                                                     |
| 2 - User and host profiles                | Profile creation, host onboarding, and preferences.                              | Deliver privacy-aware traveller and host profiles, host setup, and profile/preferences management.                                                                                                                                                                                                                                                                                                    |
| 3 - Discovery and hosting                 | Host listings, search, availability, and hosting requests.                       | Deliver listing management and publication, bounded discovery, saved hosts, host-managed availability, and the hosting-request flow.                                                                                                                                                                                                                                                                  |
| 4 - Bookings and communication            | Booking lifecycle, messaging, and notifications.                                 | Deliver conflict-safe booking decisions and essential in-app/email notifications. Direct messaging is gated on approved safety, moderation, and abuse-handling plans; it is not part of the initial MVP.                                                                                                                                                                                              |
| 5 - Community                             | Stories, posts, followers, and travel experiences.                               | Define and deliver community features only after separate product approval, including visibility, moderation, reporting, and retention requirements.                                                                                                                                                                                                                                                  |
| 6 - Trust, dashboards, and launch         | Verification, reviews, admin, testing, and deployment.                           | Complete launch testing, production deployment, and operational readiness. Provide the minimal safety-report/admin workflow before public launch; expand dashboards and admin tools as approved. Reviews require an eligible completed-stay workflow. Identity verification requires an approved provider, consent, legal basis, and retention policy; do not collect identity documents before then. |

### M5.11 platform reliability progress

M5.11 adds focused client-side cache invalidation, authoritative owner-listing
reads, and clearer pending-request lookup recovery. The shared-device session
policy and two Low findings remain deferred as documented in
[M5.11](docs/m5.11-platform-reliability-member-experience.md). This progress
does not mark M5.10 release-complete or clear its release gates.

### Phase 6 release readiness

The consolidated M5.1–M5.6 audit, Phase 6 issue register, local verification
evidence, operator actions, and remaining release gates are recorded in
[the current Phase 6 consolidated report](docs/phase-6-consolidated-go-gap-report-2026-12-08.md).
The earlier
[Phase 6 review and readiness report](docs/phase-6-review-moderation-session-reliability.md)
remains a historical record.
The M5.20 historical **NO-GO** remains unchanged; local emulator results do
not verify production configuration or authorize deployment.

### MVP and phase gates

The proposed MVP centers on accounts and profiles, host listings, discovery,
saved hosts, hosting requests and bookings, essential notifications, and safety
reporting. Community features, direct messaging, post-stay reviews, and identity
verification are not assumed to be MVP requirements. Features deferred from the
MVP need explicit product approval and their own acceptance criteria before
implementation.

Testing, security-rule validation, accessibility, and documentation are
continuous throughout delivery. Production launch also requires approved
retention/deletion policies, staffed safety operations, monitoring, and recovery
procedures. See the Phase 0 architecture for detailed milestones, requirements,
and launch gates.
