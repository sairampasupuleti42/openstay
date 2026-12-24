# Consolidated Phase 6 and M1-M6 gap report — 2026-12-08

## Final closure report — 2026-12-08 (authoritative current state)

**Executive decision: NO-GO — Phase 6 blockers remain.**

The current deployment handoff is in the repository-specific
[production deployment runbook](./production-deployment-runbook.md). The
continuation results and status classifications at the end of this report
supersede earlier snapshots below where they conflict.

- **Local implementation:** NO-GO. The HMAC source limiter is not an
  upstream password-verification throttle; trusted ingress is not provisioned
  or verified. Registration still distinguishes existing email addresses,
  and malformed security-state recovery has no authorized, auditable operator
  workflow.
- **Local verification:** Core local regression suites are GO, but overall
  local verification is **PARTIAL / NO-GO** because the full Angular app
  build repeatedly received SIGTERM (exit 143). Type-checking and focused
  Angular authentication/cache tests passed. The latest complete session
  suite passed 24/24. The first latest complete Rules run cancelled nine
  tests after a pending SDK promise; an isolated reproduction and fresh
  complete rerun passed 17/17 and 187/187.
- **Production release:** **NO-GO**. No production configuration, live
  Google provider, trusted ingress, deployment, or production data was
  accessed or verified. Production deployment remains explicitly disabled in
  the workflow and unauthorized. M5.20's historical NO-GO is preserved.

The milestone scope below follows README and the available milestone reports.
No standalone M5.1 or M5.2 implementation report was found; their scope is
limited to the README's mutual stay completion/review and blocking/private
trust-foundation statements. The Phase 6 reports do not contain the labels
A1-A4 or B1-B4; their contents are not inferred or relabeled.

### Phase and milestone completion matrix

| Phase / milestone | Status | Current evidence and remaining boundary |
| --- | --- | --- |
| Phase 0 — architecture | Baseline retained | README and architecture decisions remain the scope source; no product redesign or deployment was undertaken. |
| Phase 1 — project foundation and authentication | Implemented; locally verified in part | Angular app/spec type-checks and 57 focused auth/cache tests pass. Production Firebase configuration and the full Angular application build remain unverified. |
| Phase 2 — profiles and host onboarding | Implemented; identity verification deferred | Host participation/profile ownership and account eligibility are covered by the 185-test hosting suite. No verification provider or document-retention policy was invented. |
| Phase 3 — discovery and hosting | Implemented with documented deferrals | Listings, bounded discovery and hosting requests pass local tests. Photos and availability calendars remain deferred as documented in README. |
| Phase 4 — stays and communication | Implemented; local regression GO | Stay completion, requests, conversations and notifications are covered by the 185-test hosting suite; stay/review and Rules paths also pass their dedicated suites. |
| M5.1 — mutual stay completion and reviews | Implemented; local regression GO | Eligibility, participant state, completion/review behavior and retention interactions were exercised in the hosting and session-related suites. No new defect was found in the completed local runs. |
| M5.2 — blocking and private trust foundations | Implemented; local regression GO | Blocking, restrictions, private profile boundaries and authorization were exercised by hosting, Rules and callable-boundary tests. |
| M5.3 — reports, moderation, appeals and staff authorization | Implemented; local regression GO | Private reporting, rolling report caps, restrictions, staff/appeal paths are represented in the complete hosting suite and the runtime callable boundary suite. Production staffing and response operations remain unverified. |
| M5.4 — discovery/community privacy | Implemented with approved deferrals | Discovery opt-in, projections, blocks and public-text boundaries pass local feature tests. Existing screening limitations and documented future community work remain; no personal information is made public by the reviewed changes. |
| M5.5 — community and social features | Implemented; local regression GO | Posts, comments, follows, reactions, notifications, moderation and retention scenarios pass within the 185-test hosting suite. |
| M5.6 — release readiness | **NO-GO** | M5.6's historical release gates remain; current Phase 6 findings and the incomplete full Angular build prevent a release recommendation. |
| Phase 6 — session/security completion | **NO-GO** | Session/Rules regression evidence is complete, but effective source-based credential throttling, registration enumeration, recovery, live provider/ingress configuration, and full Angular build verification remain open. |

### M5.7–M5.20 historical milestone closure matrix

M5.20 remains the authoritative historical M5 phase decision. The table
reconciles intermediate implementation records with current local evidence;
it does not overwrite historical approvals, deferred decisions or NO-GO
recommendations.

| Milestone | Current disposition | Current evidence / boundary |
| --- | --- | --- |
| M5.7 — account lifecycle and privacy | Implemented locally; release conditions remain | Thirty-day deletion grace, cancellation/reactivation restrictions and resumable server processing remain in source. Open/legacy-case linkage, privacy/legal retention and production lifecycle execution remain unresolved. |
| M5.8 — member portability and privacy | Implemented in part | Export and discovery projections are covered by the fresh-emulator data export suite (8/8); categories and retained/legal-hold policy remain bounded by approved privacy decisions. |
| M5.9 — community moderation and appeals | Implemented locally; recovery deferred | Report and moderation decisions, independent appeals, private projections and retention are in source and local hosting regressions. Super Admin recovery remains deferred. |
| M5.10 — host/traveler integration | Implemented; release gates remain | Request/stay/listing screens and server paths remain, with current hosting regressions passing. M5.10's accessibility, production integration, live App Check and deferred policy gates are not thereby closed. |
| M5.11 — reliability and member experience | Implemented with preserved deferrals | Cache/session safety, stale async handling and UTC rules remain; shared-device and screening/date communication residuals are not silently re-decided. |
| M5.12 — support foundation/operations | Foundation implemented; operational additions were deferred | Member intake/history and existing trust workspace remain. M5.14B later implements only the owner-approved support-case subset. |
| M5.13 — support governance | Historical deferral superseded in approved scope | Earlier “no staff support workflow” wording predates the M5.14 owner decision and M5.14B implementation; it is not the current source status. |
| M5.14 / M5.14A — support policy decisions | Six defaults recorded; other choices remain deferred | Approved access, visibility, terminal closure, 365-day post-closure retention, audit and five-member aggregate defaults are retained. Exceptional access, support UID de-identification, support legal holds, member responses, cross-domain investigation and aging metrics remain unapproved/deferred. |
| M5.14B — support case management | Implemented locally and locally verified | Unit suites pass 36/36; Firestore runtime 3/3; contention 2/2. Current live staffing, IAM, support legal holds, account-deletion linkage and operational backlog are not verified. |
| M5.15 — platform integration/release readiness | Assessment only; gates remain | It recorded integration coverage gaps and release prerequisites; it did not authorize changes or production verification. |
| M5.16 — comprehensive verification/remediation | Historical local verification; superseded by current reruns | Its reported remediations remain unless current source contradicts them. Current complete session/Rules and supplemental support/export results are recorded in this report; prior broad-suite failures are not relabeled as passes. |
| M5.17 — final release readiness | Historical NO-GO preserved | Production/configuration, owner, accessibility and operational gates were not closed by later local evidence. |
| M5.18 — privacy/owner decision pack | Decision preparation, not blanket approval | Approved baselines are honored; proposals and unresolved account deletion/support/legal hold/session decisions remain deferred unless separately approved. |
| M5.19 — approved policy implementation | Implemented where supported; partial/deferred | Session/client policy, profile screening and UTC behavior remain as approved. Support UID de-identification and legal hold decisions remain open. |
| M5.19A — member-profile screening | Implemented locally; limitations remain | Screening callables and focused tests exist; heuristic/location limitations and full deployed Rules/Functions integration remain external evidence gates. |
| M5.20 — final M5 phase closure | **Historical NO-GO preserved** | M5.20 explicitly withheld deployment authorization and retained server-enforced session, App Check, operational recovery, accessibility and policy gates. This report does not reverse that decision. |
| Phase 6 / M6 completion | **Current NO-GO** | Current source and local suite evidence below close the tested paths, but HMAC upstream enforcement, account enumeration, recovery authority, provider/ingress setup and full Angular build remain open. |

### Current finding register

| Finding | Status | Executed evidence / remaining limitation |
| --- | --- | --- |
| Source-HMAC throttle and trusted ingress | **OPEN** | `sessions.test.mjs` verifies HMAC-only identifiers, trusted-header rejection, cooldown and successful sign-in behavior. The counter runs after Firebase password verification, so it does not stop upstream password checks during cooldown; no trusted ingress or secret was provisioned. |
| Google nonce, audience, issuer, signature and provider | **PARTIALLY RESOLVED** | 24/24 session tests cover nonce, audience, issuer, expiry, binding and replay with an injected verifier. Production `verifyIdToken` is wired, but live Google/OAuth configuration and signature/provider operation were not exercised. |
| Registration account enumeration | **OPEN** | Existing email still yields `already-exists`; no alternate registration/recovery flow was approved or implemented. |
| Missing/malformed security-state recovery | **PARTIALLY RESOLVED** | Fail-closed validation and cutoff consistency pass in the session suite. There is no authorized, auditable recovery operation for legitimate users with malformed state. |
| Challenge admission and cleanup convergence | **PARTIALLY RESOLVED** | Admission is transactionally capped at 100 per five-minute bucket; cleanup tests cover the 200-record cap, backlog observation, conditional deletes and partial failures. Production throughput and convergence under sustained creation are unverified. |
| Protected callable enforcement (C3) | **PARTIALLY RESOLVED** | Runtime tests cover 94/94 non-public exports anonymously and 92 with missing plus 92 with revoked sessions. Google reauthentication has separate transactional proof tests; current-session revocation has owner-bound idempotency tests. Valid-user role/ownership execution is not dynamically exercised for every endpoint. |
| Rules conversation and expression budget | **CLOSED locally for exercised cases** | Complete Rules suite: 187/187; hosting conversation suite: 185/185; focused conversation pagination: 1/1. No 1,000-expression-limit warning appeared in the complete Rules output. Deployment behavior is unverified. |
| Complete session and Rules regressions | **CLOSED locally** | Session suite: 24/24; Rules suite: 187/187; both complete with zero failed, cancelled or skipped tests. |
| C4 Functions build and generated-output parity | **CLOSED locally** | Functions TypeScript build passed; source/runtime callable and scheduler exports were inspected; isolated compiler output parity, JavaScript syntax, JSON, Rules-copy parity and whitespace checks are recorded below. |
| Angular build and integration verification | **PARTIALLY VERIFIED** | App/spec TypeScript checks and seven auth/cache spec files (57/57) pass. `ng build` attempts exit 143; no cgroup OOM event was recorded, and the signal source remains undetermined. |
| Previous finding labels A1-A4 / B1-B4 | **EVIDENCE NOT FOUND** | Those labels are absent from the repository's Phase 6 reports; no mapping or closure claim is fabricated. |

### Callable and scheduled export verification

The compiled barrel inspection found **100 callable exports**, **6 explicitly
public endpoints**, **94 protected endpoints**, and **6 scheduled functions**.
The existing endpoint matrix below records each callable's source target,
authentication/session path, visible authorization checks and test evidence.
Runtime classification derives the protected set as all exports outside the
documented public allowlist. The full boundary test passes anonymous requests
against all protected exports, missing/revoked-session probes against the 92
ordinary session-protected exports, and idempotent current-session revocation.
It does not replace valid-user role/ownership testing or HTTP/App Check
transport testing for every endpoint.

The six intentional public endpoints are `createAuthChallenge`,
`registerWithPasswordSession`, `signInWithPasswordSession`,
`establishGoogleSession`, `searchPublishedListings`, and
`getPublicListingDetails`. Initial auth challenges are public; reauthentication
challenges require the existing session ID. Google establishment requires
provider proof, and the two listing endpoints expose only public projections.

Scheduled exports inspected in source and generated output:
`expireStayCompletionWindows`, `purgeExpiredNotifications`,
`purgeExpiredSessionRecords`, `purgeExpiredSupportCases`,
`purgeExpiredTrustSafetyRecords`, and `resumeAccountDeletions`.
The session cleanup schedule is registered for every five minutes.

### Final local verification

All emulator checks used project `demo-openstay`, only Auth and Firestore,
loopback endpoints, an isolated CLI configuration and an environment with no
Firebase credential variables. `firebase emulators:exec` shut down the
emulators after each run; Storage and Hosting emulators were not started.

The emulator wrapper was:

```sh
env -i HOME=/home/codespace PATH=/home/codespace/nvm/current/bin:/home/codespace/java/current/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin XDG_CONFIG_HOME=/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-cli CLOUDSDK_CORE_DISABLE_PROMPTS=1 FIREBASE_CLI_DISABLE_UPDATE_CHECK=1 JAVA_TOOL_OPTIONS=-Xmx320m NODE_OPTIONS=--max-old-space-size=384 /home/codespace/nvm/current/bin/firebase emulators:exec --config /tmp/openstay-local-auth-firestore.json --project demo-openstay --only auth,firestore '<child command>'
```

The hosting-suite child command was:

```sh
node --test --test-concurrency=1 \
  functions/test/app-check-config.test.mjs \
  functions/test/host-participation.test.mjs \
  functions/test/listing-lifecycle.test.mjs \
  functions/test/public-listings.test.mjs \
  functions/test/hosting-requests.test.mjs \
  functions/test/conversations.test.mjs \
  functions/test/notifications.test.mjs \
  functions/test/stay-completion.test.mjs \
  functions/test/trust-foundations.test.mjs \
  functions/test/trust-safety-policy.test.mjs \
  functions/test/trust-safety-reports.test.mjs \
  functions/test/trust-safety-appeals.test.mjs \
  functions/test/trust-safety-discovery.test.mjs \
  functions/test/trust-safety-retention.test.mjs \
  functions/test/account-lifecycle.test.mjs \
  functions/test/community-posts.test.mjs \
  functions/test/community-engagement.test.mjs \
  functions/test/super-admin-governance.test.mjs
```

| Command/check | Exit / result |
| --- | --- |
| Hosting child command above under the wrapper above | **0; 185 passed, 0 failed/cancelled/skipped.** Complete hosting suite. |
| `node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 functions/test/sessions.test.mjs` under isolated local emulators | **0; 24 passed, 0 failed/cancelled/skipped.** |
| `node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 firebase/firestore.rules.test.mjs` under isolated local emulators | **0; 187 passed, 0 failed/cancelled/skipped.** No expression-budget warning. |
| Latest independent session rerun with `firebase emulators:exec --config firebase.json --project demo-openstay --only auth,firestore` and explicit loopback/credential assertions | **0; 24 passed, 0 failed/cancelled/skipped.** |
| Latest first independent complete Rules run using the same local-only wrapper | **1; 75 passed, 0 assertion failures, 9 cancelled.** The nested `draft creation requires current consent: missing consent event ID` child remained pending (`Promise resolution is still pending but the event loop has already resolved`); eight later tests were cancelled. Emulator wrapper shut down normally. |
| `node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 --test-name-pattern="listing writes enforce owner" firebase/firestore.rules.test.mjs` in fresh local emulators | **0; 17 passed, 0 failed/cancelled/skipped.** The malformed consent record was denied; the emulator logged the expected missing-field evaluation diagnostic. |
| Latest independent complete Rules rerun in a fresh local emulator | **0; 187 passed, 0 failed/cancelled/skipped.** No expression-budget warning. |
| `node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 functions/test/callable-session-boundary.test.mjs` under isolated local emulators | **0; 282 passed, 0 failed/cancelled/skipped.** |
| `node --test --test-concurrency=1 --test-timeout=90000 functions/test/data-export.test.mjs` under fresh local Auth/Firestore emulators | **0; 8 passed, 0 failed/cancelled/skipped.** |
| `node --test --test-concurrency=1 functions/test/member-support.spec.mjs functions/test/support-case-management.spec.mjs` with per-file test-process isolation | **0; 36 passed, 0 failed/cancelled/skipped.** |
| `node --test --test-concurrency=1 --test-timeout=90000 functions/test/support-firestore-runtime.test.mjs` under fresh local Auth/Firestore emulators | **0; 3 passed, 0 failed/cancelled/skipped.** |
| `node --test --test-concurrency=1 --test-timeout=90000 functions/test/support-contention-runtime.test.mjs` under fresh local Auth/Firestore emulators | **0; 2 passed, 0 failed/cancelled/skipped.** |
| Focused fresh-emulator `message read counters and participant conversation pagination stay bounded` case | **0; 1 passed.** The earlier direct run had no complete failure summary and lost its standalone emulator to SIGTERM; the isolated reproduction and complete hosting suite both passed. |
| `npm --prefix functions run build` | **0.** |
| `npm --prefix functions run build` launched concurrently with Angular type-check/config validation | **143; compiler printed `Terminated`.** The isolated rerun after the other commands completed passed, and a separate temporary-output compile matched `functions/lib` with no differences. No TypeScript diagnostic was emitted; no cgroup OOM event was recorded. Concurrency is correlated, but the SIGTERM source is not proven. |
| `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit && ./node_modules/.bin/tsc -p tsconfig.spec.json --noEmit` | **0.** Angular app and spec type checks. |
| `NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=512 ./node_modules/.bin/ng test --watch=false --isolate --include=app/core/auth/auth-session-policy.spec.ts --include=app/core/auth/auth.guard.spec.ts --include=app/core/auth/auth.service.spec.ts --include=app/core/cache/browser-cache.service.spec.ts --include=app/features/authentication/shared/auth-page.component.spec.ts --include=app/features/authentication/shared/auth-page.login.spec.ts --include=app/features/authentication/shared/auth-page.verification.spec.ts` | **0; 7 files, 57 tests passed.** Angular test bundle generated successfully. |
| `npm run test:config` | **0; 12 passed, 0 failed/skipped.** |
| `NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=768 FIREBASE_CONFIG_TARGET=preview FIREBASE_API_KEY=test-api-key FIREBASE_AUTH_DOMAIN=demo-openstay.example.test FIREBASE_PROJECT_ID=demo-openstay FIREBASE_FIRESTORE_DATABASE_ID=test-database FIREBASE_STORAGE_BUCKET=demo-openstay.example.test FIREBASE_MESSAGING_SENDER_ID=123456789 FIREBASE_APP_ID=test-app-id APP_CHECK_SITE_KEY=test-site-key npm run build -- --configuration development --output-path /tmp/openstay-final-ng-20261208 --no-progress` | **143; incomplete.** `ng build` printed `Terminated` without compiler diagnostics. The current cgroup had no memory cap; `memory.events` reported zero OOM/OOM-kill events. No full Angular build pass is claimed. |
| Compiled `functions/lib/index.js` export inspection | **0; 100 callables and 6 schedules**, matching the source barrel's registration. |
| `test ! -e /tmp/openstay-functions-parity-20261208 && ./functions/node_modules/.bin/tsc -p functions/tsconfig.json --outDir /tmp/openstay-functions-parity-20261208 && diff -qr functions/lib /tmp/openstay-functions-parity-20261208` | **0; no differences.** |
| `find functions/lib -type f -name '*.js' -print0 \| xargs -0 -r -n1 node --check` | **0; no syntax errors.** |
| JSON parsing of `firebase.json` and `firebase/firestore.indexes.json`; `cmp -s firestore.rules firebase/firestore.rules`; `git diff --check` | **Pass.** |

The supplemental export/support batch was initially invoked with
`--test-isolation=none` across multiple files and exited 1. This reused
Firebase Admin's default app across test modules (`app/duplicate-app` and
`app/app-deleted`) and shared fixed emulator audit fixtures: the support
authorization assertion observed 107 denial records instead of 6, and the
retention sweep still reported a later page. The unit suites passed with
Node's normal per-file process isolation; each emulator-backed file passed on
a fresh `demo-openstay` Auth/Firestore emulator. This was test-runner and
fixture contamination, not an implementation failure; no assertions were
removed or weakened. A preliminary wrapper attempt also exited 1 before
emulator startup because the already-cleaned `/tmp/openstay-local-auth-firestore.json`
configuration was unavailable; the successful reruns used `firebase.json`
with only Auth and Firestore enabled.

The first latest complete Rules invocation did not report an authorization
assertion failure and did not lose its emulator: the emulator wrapper shut
down normally after Node cancelled the pending nested test and eight following
tests. The expected `Property eventId is undefined on object` Rules diagnostic
was followed by a pending Firestore SDK operation. Running the complete
listing-lifecycle Rules test alone passed 17/17, and a fresh complete Rules
rerun passed 187/187. No expression-budget warning, emulator port conflict, or
OOM was observed. This establishes that the current final suite passes but
does not identify the transient unresolved-promise cause; the cancelled first
run is explicitly not counted as a pass. The previous conversation-pagination
marker was likewise followed by a successful isolated reproduction and
complete hosting suite. Angular exit 143 remains an external process
termination with no identified signal source, not a build pass.

### Remaining owner and infrastructure decisions

- **Infrastructure-only:** trusted-ingress source attestation and secret
  provisioning/rotation; live Google OAuth client/audience and provider
  verification; production App Check site key/authorized-domain setup; and
  deployment-time scheduler, IAM, monitoring and recovery validation. None
  was accessed or changed.
- **Policy/workflow:** a non-enumerating registration/recovery experience and
  an auditable recovery path for malformed security state require explicit
  product/security owner decisions; no success-shaped fallback was introduced.
- **Registration detail:** Firebase's email-enumeration protection masks
  selected sign-in and reset responses but does not suppress `EMAIL_EXISTS`
  from a sign-up request. The current callable maps that response to
  `already-exists`; enabling the Firebase setting alone therefore does not
  close the observed endpoint behavior. See the Identity Platform guidance
  linked below.
- **External verification:** human accessibility/device checks, production
  Firebase Rules/provider configuration, operational capacity/alerts and
  production data behavior remain unverified and unauthorized.

### Production configuration and deployment handoff

These are prerequisites for a separately authorized release, not evidence
that any production setting is currently present. The production project alias
is `open-stay`; the configured Firestore database ID is
`ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8`. Do not run these
commands as part of this local task.

1. **Firebase project, database, providers and domains**
   - In Firebase Console, confirm project `open-stay` has the named Firestore
     database in the approved region, and enable Email/Password and Google
     sign-in. Configure only the real production application domains under
     Authentication > Settings > Authorized domains; do not add localhost to
     production.
   - Create/use the production Web App and record its API key, auth domain,
     project ID, Firestore database ID, storage bucket, sender ID, and app ID.
     Set the matching GitHub production **variables** required by
     `.github/workflows/deploy.yml`: `FIREBASE_API_KEY`,
     `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`,
     `FIREBASE_FIRESTORE_DATABASE_ID`, `FIREBASE_STORAGE_BUCKET`,
     `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`,
     `FIREBASE_MEASUREMENT_ID` (optional), and `APP_CHECK_SITE_KEY`.
   - In Google Cloud, create a score-based reCAPTCHA Enterprise Web key scoped
     to the actual production domains, register it for the Firebase Web App
     under App Check, and verify valid token issuance before enabling App
     Check enforcement for callable Functions, Authentication, Firestore and
     Storage. This is separate from the local callable-wrapper tests.

2. **Functions configuration, HMAC secret and IAM**
   - Put the production Firebase Web API key and Google OAuth Web client ID
     in the ignored `functions/.env.open-stay` file as
     `OPENSTAY_FIREBASE_WEB_API_KEY=...` and `GOOGLE_OAUTH_CLIENT_ID=...`. These
     values must match the Firebase project and the `aud` accepted by the
     Google sign-in client. Do not commit the file.
   - Generate a cryptographically random value of at least 32 bytes and set
     the secret interactively in the correct project:
     `firebase functions:secrets:set OPENSTAY_SOURCE_HMAC_SECRET --project open-stay`.
     Restrict Secret Manager access to the Functions runtime identity and
     confirm only the password sign-in/reauth callables bind this secret.
   - Identify the deployed Functions runtime service account and grant only
     the resource-level roles required by the code: Firestore data access
     (`roles/datastore.user`), Firebase Authentication Admin operations
     (`roles/firebaseauth.admin`), Secret Manager access on the HMAC secret,
     and `roles/iam.serviceAccountTokenCreator` on the signing identity where
     required for `createCustomToken`. Confirm scheduler invocation and
     service-agent roles are provisioned by the deployment tooling; do not
     grant project Owner/Editor as a shortcut. Validate access by running
     the production smoke checks after separate authorization.
   - **Open prerequisite:** this repository does not implement a trusted
     source-attestation ingress. A gateway must derive the client address
     from trusted transport metadata, overwrite caller-supplied attestation
     headers, sign the exact timestamp/address format consumed in
     `functions/src/auth/sessions.ts`, and prevent direct invocation that
     bypasses that gateway. Do not enable the source-HMAC control as a claimed
     effective upstream throttle until that architecture is implemented and
     tested. Pre-rejecting a shared source before password verification would
     violate the approved rule not to block a valid user sharing that source.
   - Do not claim real Google verification from the injected-verifier tests:
     the production path calls `OAuth2Client.verifyIdToken` and binds its
     verified `sub`, nonce, audience, issuer and time claims to the Firebase
     identity/challenge, but the production OAuth client ID and live signed
     provider exchange have not been configured or exercised.

3. **Rules, indexes, CI environment, operations and rollback**
   - Review `firebase/firestore.rules` and its byte-identical root copy, then
     deploy Rules/indexes only after an authorized release gate:
     `cmp -s firestore.rules firebase/firestore.rules &&
     firebase deploy --only firestore:rules,firestore:indexes --project open-stay`.
     Verify the deployed database's composite indexes in Cloud Console or
     `gcloud firestore indexes composite list --database=ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8 --project=open-stay`.
   - In GitHub Settings, protect `main`; create the `production` environment;
     restrict its deployment branch to `main`; require independent reviewers,
     prevent self-review and bypass, and put the Firebase service-account JSON
     in one existing secret name accepted by the workflow
     (`FIREBASE_SERVICE_ACCOUNT_OPENSTAY_A011A`,
     `FIREBASE_SERVICE_ACCOUNT_OPENSTAY`, or `FIREBASE_SERVICE_ACCOUNT`).
     Run `node scripts/validate-firebase-deployment.mjs` with that secret
     present in the protected job. The current production workflow job has
     `if: false`; enabling or running it requires a separately reviewed source
     change and explicit deployment authorization.
   - Once the release workflow is reviewed and authorized, the full Firebase
     resource deployment command is
     `firebase deploy --only firestore,functions,hosting --project open-stay`.
     The currently checked-in Hosting deploy action alone does not deploy
     Firestore Rules/indexes or Functions; use the protected job only after it
     is deliberately updated and reviewed.
   - Before release, set alert ownership and thresholds for Functions errors,
     Auth abuse, scheduler failures/backlog, Firestore capacity/cost, App
     Check rejection, and billing budgets. Exercise account/session recovery,
     backup restore, and rollback in a staging environment. For Hosting, keep
     the previous live release and use Firebase Console > Hosting & Serverless
     > Hosting > Release history > Roll back. For each second-generation
     Function, record the current Cloud Run service/revision with
     `gcloud run revisions list --service=FUNCTION_NAME --region=us-central1 --project=open-stay`
     and validate a staging rollback using
     `gcloud run services update-traffic FUNCTION_NAME --to-revisions=KNOWN_GOOD_REVISION=100 --region=us-central1 --project=open-stay`.
     Recheck the revision and scheduler after rollback; a later Firebase
     deploy may reset service traffic. Do not run these commands against
     production until the separate authorization and staging exercise are
     complete. No monitoring, backup, recovery, or rollback evidence exists
     in the local repository.
   - After approval only, verify configuration without exposing credentials:
     run `npm run config:firebase`, `npm run test:config`,
     `npm run typecheck`, `npm test -- --watch=false`,
     `npm --prefix functions run build`, JSON parsing, Rules parity and the
     complete local Auth/Firestore suites; then use the protected production
     workflow. A local pass is not production evidence.

Official setup references: [Functions environment and secrets](https://firebase.google.com/docs/functions/config-env),
[App Check with reCAPTCHA Enterprise](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider),
[Firebase Authentication email enumeration protection](https://docs.cloud.google.com/identity-platform/docs/admin/email-enumeration-protection),
[custom token IAM requirements](https://firebase.google.com/docs/auth/admin/create-custom-tokens),
[Firestore Rules deployment](https://firebase.google.com/docs/rules/manage-deploy),
[Cloud Run ingress controls](https://docs.cloud.google.com/run/docs/securing/ingress),
[Cloud Run Functions revision rollouts](https://codelabs.developers.google.com/codelabs/revisions-2nd-gen-cloud-functions-traffic-splitting-gradual-rollout-rollbacks),
and [GitHub deployment environments](https://docs.github.com/actions/reference/deployments-and-environments).

No production access, deployment, migration, commit, push, branch change or
data operation occurred.

---

## Superseded recovery snapshot — prior to final reruns

The following records the earlier verification state. It is retained for
history; use the authoritative final results above for current status.

**Decision: NO-GO — Phase 6 blockers remain.** The current complete session
and Rules suites passed, but the source-based credential throttle, signup
enumeration, challenge admission/capacity, and authorized security-state
recovery are still unresolved. Real Google provider behavior and deployed
ingress remain unverified. Earlier sections below are historical snapshots.

### Diagnosis and recovery

- The preserved interrupted session output
  `files/sec09-session-suite.log` reports one cancelled test-file worker,
  `Promise resolution is still pending but the event loop has already
  resolved`; it identifies no individual failed assertion. A later complete
  session run already passed 20/20, and the fresh final run below again passed.
  The prior full Rules output was temporary and no longer exists; the recorded
  evidence is two test-file worker failures during the listing authorization
  group, with no underlying assertion and 70/71 and 68/69 runner counts.
  The separate direct run lost Firestore with exit 143 and was stopped after
  connection-refused timeouts. Neither incomplete run is a pass. The original
  emitter of the termination signals is unknown; no cgroup OOM events/kills
  were recorded, and no active listener occupied the test ports beforehand.
  A no-worker Node test run with bounded Java/Node heaps completed both suites;
  this is a working execution strategy, not proof of the earlier signal cause.
- The previous two conversation failures affected legitimate conversation
  and message reads through `canReadConversation`, where adding canonical
  session/security reads to participant, consent, restriction, and lock
  lookups exceeded the Rules document-access budget. Current Rules reuse the
  caller's participant account lookup while checking the same canonical
  security cutoff; the focused conversation/fallback/cutoff and listing run
  passed 20/20 and the complete Rules suite passed 187/187.
- Historical Firestore emulator logs identify the 1,000-expression warning
  on denied listing create/update operations (then lines 592/597 and the
  catch-all deny). Current staged listing authorization and validation
  preserve both checks and valid boundary cases. The final complete Rules log
  contains no `maximum of 1000` or `1000 expressions` warning; expected
  permission-denied and evaluation-error diagnostics remain for negative
  tests, including malformed fixtures.
- The first focused staff authorization run failed two tests because those
  tests seeded a session but omitted the canonical security state and mirrored
  profile cutoff. Two other tests returned the expected error code early,
  without reaching their intended authorization check. Their local fixture now
  seeds matching state without changing the security assertions. The listing
  lifecycle fixture and its HTTP/App Check subprocess had the same missing
  state; those fixtures were corrected. Full staff-policy and listing-lifecycle
  files now pass 7/7 and 22/22, respectively. The common
  `ensureTestSession` helper still creates only a session, and other test
  files using it have not been comprehensively revalidated; their fixture
  compatibility remains an evidence gap, not a production bypass.
- The earlier module-presence scan misclassified `hosting/public-listings.ts`
  due to a wrong module path and expected one scheduler where six exist. It
  also falsely claimed both special auth endpoints call `assertValidSession`.
  `reauthenticateGoogleSession` instead verifies fresh Google identity and
  validates the target session/security/profile and challenge transactionally.
  `revokeCurrentSession` checks authenticated UID, SID shape and record owner,
  deliberately allowing an idempotent retry for a missing/already-revoked
  session. The latter is not a general protected-business operation.

### Historical finding register — superseded

| Finding | Status | Executed evidence / limitation |
| --- | --- | --- |
| Source-HMAC throttle and trusted ingress | OPEN | No trustworthy source extractor or limiter has been implemented; source spoofing, HMAC-secret and concurrent-window tests cannot run. Shared-source cooldown behavior remains an owner decision. |
| Google nonce, audience, issuer, signature and provider | PARTIALLY RESOLVED | Final session suite 20/20 includes injected-verifier claim, nonce, binding and replay cases. `verifyIdToken` supplies production cryptographic verification; live provider, signature/configuration and OAuth propagation are not demonstrated by mocked tests. |
| Registration enumeration | OPEN | Existing email still produces `already-exists`; the alternative registration flow is not implemented. |
| Missing/malformed security-state recovery | PARTIALLY RESOLVED | Final session tests establish fail-closed behavior, cutoff and races; authorized, auditable identity recovery requires an owner-approved procedure. |
| Challenge admission and cleanup convergence | OPEN | Final session tests exercise >200 records and stale-delete/partial-failure behavior. Admission is unbounded, and five-minute/200-delete batches do not guarantee convergence. |
| Protected callable enforcement | PARTIALLY RESOLVED | Runtime `.run` checks cover all 94 non-public exports anonymously and 92 with missing and revoked sessions, plus idempotent single-session revocation. Google reauth uses its own transactional proof path. This is not a full HTTP transport/role/ownership integration test for every export. |
| Rules conversation and expression budget | CLOSED locally for exercised cases | Final focused 20/20 and complete Rules 187/187; no 1,000-expression warning in final complete output. Deploy-time Rules behavior remains unverified. |
| Complete session and Rules regression | CLOSED locally | Final runs below completed with 20/20 and 187/187, respectively, and zero failures/cancellations/skips. |
| Legacy test fixtures | PARTIALLY RESOLVED | Staff and listing fixtures corrected and full files passed; other callers of the legacy session fixture have not all been checked for canonical-state setup. |
| C4 build/output parity | CLOSED locally | Final Functions build, isolated comparison, JS syntax, JSON parsing, Rules parity and diff whitespace checks passed. |

### Prior local verification — superseded

The following launcher was used with a clean environment and only Auth and
Firestore emulators:

```sh
env -i HOME=/home/codespace PATH=/home/codespace/nvm/current/bin:/home/codespace/java/current/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin XDG_CONFIG_HOME=/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-cli CLOUDSDK_CORE_DISABLE_PROMPTS=1 FIREBASE_CLI_DISABLE_UPDATE_CHECK=1 JAVA_TOOL_OPTIONS=-Xmx320m NODE_OPTIONS=--max-old-space-size=384 /home/codespace/nvm/current/bin/firebase emulators:exec --config /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/sec09-emulator.json --project demo-openstay --only auth,firestore '<child command>'
```

For the full Rules, session and focused authorization runs, the child command
first asserted `GCLOUD_PROJECT=demo-openstay`, Firestore
`127.0.0.1:18667`, Auth `127.0.0.1:18670`, and absence of
`GOOGLE_APPLICATION_CREDENTIALS`; the callable-boundary test performs the
same checks itself. Child commands and results:

| Child command | Exit / result |
| --- | --- |
| `node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 /workspaces/openstay/firebase/firestore.rules.test.mjs` | 0; 187 passed, 0 failed/cancelled/skipped; complete. Expected denied-operation diagnostics; no 1,000-expression warning. |
| `node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 /workspaces/openstay/functions/test/sessions.test.mjs` | 0; 20 passed, 0 failed/cancelled/skipped; complete. Negative cleanup race logs are expected. |
| `node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 /workspaces/openstay/functions/test/callable-session-boundary.test.mjs` | 0; 282 passed, 0 failed/cancelled/skipped. Includes 94 anonymous, 92 missing-session, 92 revoked-session cases and parent/idempotency tests. |
| `node --test --test-isolation=none --test-timeout=90000 /workspaces/openstay/functions/test/trust-safety-policy.test.mjs` | 0; 7/7 passed, no skips. |
| `node --test --test-isolation=none --test-timeout=90000 /workspaces/openstay/functions/test/listing-lifecycle.test.mjs` | 0; 22/22 passed, no skips. Invalid App Check token warnings are expected negative cases. |
| `node --test --test-concurrency=1 --test-timeout=90000 --test-name-pattern="conversation and notification\|conversation reads can fall back\|account-wide cutoff\|listing writes enforce owner" /workspaces/openstay/firebase/firestore.rules.test.mjs` | 0; 20/20 passed, no skips. |

The first focused staff run exited 1 (2/4 passed; two expected
`permission-denied` but received `failed-precondition` from absent canonical
state). Its listing command did not run. After correcting the fixtures, the
focused staff/listing commands passed 4/4 and 1/1. The first complete listing
file then passed 21/22; the HTTP/App Check wrapper test received
`FAILED_PRECONDITION` instead of `INVALID_ARGUMENT` because its subprocess
also lacked canonical state. The corrected full rerun passed as above.

`NODE_OPTIONS=--max-old-space-size=512 npm --prefix functions run build`
exited 0. `NODE_OPTIONS=--max-old-space-size=512
./functions/node_modules/.bin/tsc -p functions/tsconfig.json --outDir
/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/final-recovery-build`
followed by `diff -qr functions/lib
/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/final-recovery-build`
exited 0. All generated JS passed `find functions/lib -type f -name '*.js'
-print0 | xargs -0 -n1 node --check`; Firebase/index JSON parsed, Rules copies
matched and `git diff --check` passed. No generated output was copied by hand.

### Callable endpoint matrix

Each row names the exported endpoint, its actual wrapper target, the session
path, named authorization checks visible in that handler, and executed or
existing test coverage. Named-check extraction does not establish that all
ownership, nested helper, restriction, or role checks have been exhaustively
reviewed; where no named check was extracted, the handler is the source of
truth. The runtime boundary test bypasses HTTP token/App Check transport and
does not prove valid-user authorization for every endpoint. For public
bootstrap, Google establishment requires a Firebase Google identity and
provider proof; `createAuthChallenge` additionally requires a valid session
when issued for reauthentication.

<!-- CALLABLE_MATRIX_START -->
| Callable | Source and enforcement path | Auth/session | Additional checks visible in handler | Test evidence |
| --- | --- | --- | --- | --- |
| `getMyAccountLifecycle` | [`readLifecycle`](../functions/src/account/account-lifecycle.ts#L229) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `deactivateMyAccount` | [`deactivateAccount`](../functions/src/account/account-lifecycle.ts#L275) | Auth + session via caller | assertLifecycleNotSuperAdmin | boundary anonymous/missing/revoked |
| `reactivateMyAccount` | [`reactivateAccount`](../functions/src/account/account-lifecycle.ts#L309) | Auth + session via caller | assertLifecycleNotSuperAdmin | boundary anonymous/missing/revoked |
| `requestMyAccountDeletion` | [`requestAccountDeletion`](../functions/src/account/account-lifecycle.ts#L352) | Auth + session via caller | assertLifecycleNotSuperAdmin, assertRecentSignIn | boundary anonymous/missing/revoked |
| `cancelMyAccountDeletion` | [`cancelAccountDeletion`](../functions/src/account/account-lifecycle.ts#L399) | Auth + session via caller | assertRecentSignIn, assertLifecycleNotSuperAdmin | boundary anonymous/missing/revoked |
| `getMyDataExportPage` | [`readDataExportPage`](../functions/src/account/data-export.ts#L124) | Auth + session via assertValidSession | assertEligible, validatePublishedParent, readBlockRelationship | boundary anonymous/missing/revoked |
| `saveOwnMemberProfile` | [`saveMemberProfile`](../functions/src/account/member-profile.ts#L51) | Auth + session via assertValidSession | requireVerified | boundary anonymous/missing/revoked |
| `createAuthChallenge` | [`createChallengeHandler`](../functions/src/auth/sessions.ts#L193) | Public; optional SID-bound reauth challenge | No named check identified; inspect handler | session tests |
| `registerWithPasswordSession` | [`registerPasswordSessionHandler`](../functions/src/auth/sessions.ts#L237) | Public; password registration | No named check identified; inspect handler | session tests |
| `signInWithPasswordSession` | [`signInPasswordSessionHandler`](../functions/src/auth/sessions.ts#L282) | Public; password sign-in | No named check identified; inspect handler | session tests |
| `establishGoogleSession` | [`establishGoogleSessionHandler`](../functions/src/auth/sessions.ts#L304) | Firebase Google identity and one-time provider proof | No named check identified; inspect handler | session tests |
| `reauthenticatePasswordSession` | [`reauthenticatePasswordSessionHandler`](../functions/src/auth/sessions.ts#L462) | Auth + session via assertValidSession | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `reauthenticateGoogleSession` | [`reauthenticateGoogleSessionHandler`](../functions/src/auth/sessions.ts#L503) | Fresh Google auth; transactional session/challenge checks | No named check identified; inspect handler | boundary anonymous; session tests |
| `revokeCurrentSession` | [`revokeCurrentSessionHandler`](../functions/src/auth/sessions.ts#L655) | Firebase auth + SID; owner-bound idempotent revocation | No named check identified; inspect handler | boundary anonymous/idempotency; session tests |
| `revokeAllUserSessions` | [`revokeAllUserSessionsHandler`](../functions/src/auth/sessions.ts#L682) | Auth + session via assertValidSession | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `getCommunityFeed` | [`listFeed`](../functions/src/community/engagement.ts#L259) | Auth + session via caller | assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `getCommunityPostEngagement` | [`readPostEngagement`](../functions/src/community/engagement.ts#L483) | Auth + session via caller | assertEligible, validatePublishedParent, readBlockRelationship | boundary anonymous/missing/revoked |
| `setCommunityFollow` | [`updateFollow`](../functions/src/community/engagement.ts#L532) | Auth + session via caller | assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `setCommunityReaction` | [`updateReaction`](../functions/src/community/engagement.ts#L677) | Auth + session via caller | assertEligible, validatePublishedParent | boundary anonymous/missing/revoked |
| `listCommunityComments` | [`readComments`](../functions/src/community/engagement.ts#L744) | Auth + session via caller | assertEligible, validatePublishedParent, readBlockRelationship | boundary anonymous/missing/revoked |
| `createCommunityComment` | [`createComment`](../functions/src/community/engagement.ts#L821) | Auth + session via caller | assertEligible, validatePublishedParent | boundary anonymous/missing/revoked |
| `updateCommunityComment` | [`editComment`](../functions/src/community/engagement.ts#L890) | Auth + session via caller | assertEligible, validatePublishedParent | boundary anonymous/missing/revoked |
| `deleteCommunityComment` | [`removeComment`](../functions/src/community/engagement.ts#L944) | Auth + session via caller | assertEligible | boundary anonymous/missing/revoked |
| `getCommunityNotificationPreferences` | [`readNotificationPreferences`](../functions/src/community/engagement.ts#L1003) | Auth + session via caller | assertEligible | boundary anonymous/missing/revoked |
| `setCommunityNotificationPreferences` | [`updateNotificationPreferences`](../functions/src/community/engagement.ts#L1028) | Auth + session via caller | assertEligible | boundary anonymous/missing/revoked |
| `createCommunityPostDraft` | [`createPostDraft`](../functions/src/community/posts.ts#L336) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `updateCommunityPostDraft` | [`updatePostDraft`](../functions/src/community/posts.ts#L393) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `publishCommunityPost` | [`publishPost`](../functions/src/community/posts.ts#L422) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `unpublishCommunityPost` | [`unpublishPost`](../functions/src/community/posts.ts#L471) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `deleteCommunityPost` | [`deletePost`](../functions/src/community/posts.ts#L514) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `getCommunityPost` | [`readCommunityPost`](../functions/src/community/posts.ts#L570) | Auth + session via caller | assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `listMyCommunityPosts` | [`listMemberPosts`](../functions/src/community/posts.ts#L624) | Auth + session via caller | assertEligible | boundary anonymous/missing/revoked |
| `openConversation` | [`getOrCreateConversation`](../functions/src/hosting/conversations.ts#L281) | Auth + session via caller | assertRequestParticipants, eligibleParticipants, eligibleTraveller, assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `sendConversationMessage` | [`sendMessage`](../functions/src/hosting/conversations.ts#L400) | Auth + session via caller | assertRequestParticipants, eligibleTraveller, eligibleParticipants, assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `reactToConversationMessage` | [`toggleMessageReaction`](../functions/src/hosting/conversations.ts#L532) | Auth + session via caller | assertRequestParticipants, eligibleTraveller, eligibleParticipants, assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `deleteConversationMessage` | [`deleteMessage`](../functions/src/hosting/conversations.ts#L615) | Auth + session via caller | assertRequestParticipants, eligibleTraveller, eligibleParticipants, assertEligible | boundary anonymous/missing/revoked |
| `listConversations` | [`listParticipantConversations`](../functions/src/hosting/conversations.ts#L679) | Auth + session via caller | assertEligibleOutsideTransaction, eligibleTraveller, eligibleParticipants | boundary anonymous/missing/revoked |
| `markConversationRead` | [`markRead`](../functions/src/hosting/conversations.ts#L794) | Auth + session via caller | assertRequestParticipants, eligibleParticipants, assertEligible | boundary anonymous/missing/revoked |
| `getMyDashboardSummary` | [`loadMyDashboardSummary`](../functions/src/hosting/dashboard-summary.ts#L54) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `acceptHostParticipation` | [`recordParticipationEvent`](../functions/src/hosting/host-participation.ts#L36) | Auth + session via assertValidSession | assertEligible | boundary anonymous/missing/revoked |
| `withdrawHostParticipation` | [`recordParticipationEvent`](../functions/src/hosting/host-participation.ts#L36) | Auth + session via assertValidSession | assertEligible | boundary anonymous/missing/revoked |
| `saveOwnHostProfile` | [`saveHostProfile`](../functions/src/hosting/host-profile.ts#L27) | Auth + session via assertValidSession | assertEligible | boundary anonymous/missing/revoked |
| `createHostingRequest` | [`createRequest`](../functions/src/hosting/hosting-requests.ts#L122) | Auth + session via caller | assertEligible, readBlockRelationship, eligibleHost | boundary anonymous/missing/revoked |
| `decideHostingRequest` | [`transitionRequest`](../functions/src/hosting/hosting-requests.ts#L229) | Auth + session via caller | assertEligible, eligibleHost, readBlockRelationship | boundary anonymous/missing/revoked |
| `listHostHostingRequests` | [`listRequests`](../functions/src/hosting/hosting-requests.ts#L469) | Auth + session via activeCaller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listTravellerHostingRequests` | [`listRequests`](../functions/src/hosting/hosting-requests.ts#L469) | Auth + session via activeCaller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `getHostingRequest` | [`getRequest`](../functions/src/hosting/hosting-requests.ts#L499) | Auth + session via activeCaller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `archiveListing` | [`transitionListing`](../functions/src/hosting/listing-lifecycle.ts#L108) | Auth + session via assertValidSession | assertEligible | boundary anonymous/missing/revoked |
| `pauseListing` | [`transitionListing`](../functions/src/hosting/listing-lifecycle.ts#L108) | Auth + session via assertValidSession | assertEligible | boundary anonymous/missing/revoked |
| `publishListing` | [`transitionListing`](../functions/src/hosting/listing-lifecycle.ts#L108) | Auth + session via assertValidSession | assertEligible | boundary anonymous/missing/revoked |
| `resumeListing` | [`transitionListing`](../functions/src/hosting/listing-lifecycle.ts#L108) | Auth + session via assertValidSession | assertEligible | boundary anonymous/missing/revoked |
| `markNotificationRead` | [`readOneNotification`](../functions/src/hosting/notifications.ts#L366) | Auth + session via activeCaller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `markAllNotificationsRead` | [`readAllNotifications`](../functions/src/hosting/notifications.ts#L404) | Auth + session via activeCaller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `searchPublishedListings` | [`searchPublicListings`](../functions/src/hosting/public-listings.ts#L192) | Public listing projection | No named check identified; inspect handler | public-listings tests (existing) |
| `getPublicListingDetails` | [`loadPublicListingDetails`](../functions/src/hosting/public-listings.ts#L268) | Public listing projection | No named check identified; inspect handler | public-listings tests (existing) |
| `initiateStayCompletion` | [`initiateCompletion`](../functions/src/hosting/stay-completion.ts#L248) | Auth + session via caller | participants, assertEligibleParticipants | boundary anonymous/missing/revoked |
| `confirmStayCompletion` | [`confirmCompletion`](../functions/src/hosting/stay-completion.ts#L335) | Auth + session via caller | participants, assertEligibleParticipants | boundary anonymous/missing/revoked |
| `disputeStayCompletion` | [`disputeCompletion`](../functions/src/hosting/stay-completion.ts#L467) | Auth + session via caller | participants, assertEligibleParticipants | boundary anonymous/missing/revoked |
| `submitStayReview` | [`submitReview`](../functions/src/hosting/stay-completion.ts#L540) | Auth + session via caller | participants, assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `submitMemberSupportRequest` | [`submitRequest`](../functions/src/support/member-support.ts#L205) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listMyMemberSupportRequests` | [`listMyRequests`](../functions/src/support/member-support.ts#L248) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listSupportCases` | [`listStaffCases`](../functions/src/support/member-support.ts#L296) | Auth + session via supportCaller | requireSupportPermission, hasSupportConflict | boundary anonymous/missing/revoked |
| `getSupportCase` | [`getStaffCase`](../functions/src/support/member-support.ts#L345) | Auth + session via supportCaller | requireSupportPermission, hasSupportConflict | boundary anonymous/missing/revoked |
| `listSupportCaseNotes` | [`listStaffCaseNotes`](../functions/src/support/member-support.ts#L395) | Auth + session via supportCaller | requireSupportPermission, hasSupportConflict | boundary anonymous/missing/revoked |
| `assignSupportCase` | [`setCaseAssignment`](../functions/src/support/member-support.ts#L438) | Auth + session via supportCaller | requireSupportPermission, hasSupportConflict | boundary anonymous/missing/revoked |
| `updateSupportCaseStatus` | [`transitionCaseStatus`](../functions/src/support/member-support.ts#L489) | Auth + session via supportCaller | requireSupportPermission, hasSupportConflict | boundary anonymous/missing/revoked |
| `addSupportCaseNote` | [`addStaffCaseNote`](../functions/src/support/member-support.ts#L551) | Auth + session via supportCaller | requireSupportPermission, hasSupportConflict | boundary anonymous/missing/revoked |
| `getSupportCaseMetrics` | [`readSupportCaseMetrics`](../functions/src/support/member-support.ts#L617) | Auth + session via supportCaller | requireSupportPermission, hasSupportConflict | boundary anonymous/missing/revoked |
| `submitModerationAppeal` | [`submitAppeal`](../functions/src/trust-safety/appeals.ts#L114) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listMyModerationAppeals` | [`listMemberAppeals`](../functions/src/trust-safety/appeals.ts#L275) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listMyAppealableDecisions` | [`listAppealableDecisions`](../functions/src/trust-safety/appeals.ts#L309) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `getMyModerationAppeal` | [`getMemberAppeal`](../functions/src/trust-safety/appeals.ts#L357) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listAppealsForReview` | [`listReviewAppeals`](../functions/src/trust-safety/appeals.ts#L385) | Auth + session via caller | assertStaffPermission | boundary anonymous/missing/revoked |
| `claimAppealForReview` | [`claimAppeal`](../functions/src/trust-safety/appeals.ts#L492) | Auth + session via caller | assertStaffPermission, assertIndependentReviewer | boundary anonymous/missing/revoked |
| `decideModerationAppeal` | [`decideAppeal`](../functions/src/trust-safety/appeals.ts#L548) | Auth + session via caller | assertStaffPermission, assertIndependentReviewer | boundary anonymous/missing/revoked |
| `moderateCommunityContent` | [`moderateContent`](../functions/src/trust-safety/community-moderation.ts#L135) | Auth + session via caller | assertStaffPermission | boundary anonymous/missing/revoked |
| `listMyCommunityModerationDecisions` | [`listMemberDecisions`](../functions/src/trust-safety/community-moderation.ts#L371) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `setMemberDiscoveryConsent` | [`updateDiscoveryConsent`](../functions/src/trust-safety/discovery.ts#L97) | Auth + session via caller | assertEligible | boundary anonymous/missing/revoked |
| `getMemberDiscoveryConsent` | [`readDiscoveryConsent`](../functions/src/trust-safety/discovery.ts#L171) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `setMemberDiscoveryVisibility` | [`updateDiscoveryVisibility`](../functions/src/trust-safety/discovery.ts#L183) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `searchDiscoverableMembers` | [`searchMembers`](../functions/src/trust-safety/discovery.ts#L404) | Auth + session via caller | assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `getDiscoverableMemberProfile` | [`readDiscoverableMemberProfile`](../functions/src/trust-safety/discovery.ts#L532) | Auth + session via caller | assertEligible, readBlockRelationship | boundary anonymous/missing/revoked |
| `setStaffRole` | [`changeStaffRole`](../functions/src/trust-safety/policy.ts#L418) | Auth + session via requireCaller | assertStaffPermission | boundary anonymous/missing/revoked |
| `listStaffRoles` | [`readStaffRoles`](../functions/src/trust-safety/policy.ts#L519) | Auth + session via requireCaller | assertStaffPermission | boundary anonymous/missing/revoked |
| `applyModerationRestriction` | [`applyRestriction`](../functions/src/trust-safety/policy.ts#L552) | Auth + session via requireCaller | assertStaffPermission | boundary anonymous/missing/revoked |
| `revokeModerationRestriction` | [`revokeRestriction`](../functions/src/trust-safety/policy.ts#L730) | Auth + session via requireCaller | assertStaffPermission | boundary anonymous/missing/revoked |
| `submitTrustReport` | [`submitReport`](../functions/src/trust-safety/reports.ts#L148) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listMyTrustReports` | [`listReporterReports`](../functions/src/trust-safety/reports.ts#L501) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listModerationCases` | [`listCases`](../functions/src/trust-safety/reports.ts#L538) | Auth + session via caller | assertStaffPermission, caseAccessDenied | boundary anonymous/missing/revoked |
| `getModerationCase` | [`getCase`](../functions/src/trust-safety/reports.ts#L586) | Auth + session via caller | assertStaffPermission, caseAccessDenied | boundary anonymous/missing/revoked |
| `getTrustSafetyAccess` | [`getStaffAccess`](../functions/src/trust-safety/reports.ts#L745) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `updateModerationCase` | [`updateCase`](../functions/src/trust-safety/reports.ts#L775) | Auth + session via caller | assertStaffPermission, caseAccessDenied | boundary anonymous/missing/revoked |
| `addModerationCaseNote` | [`addCaseNote`](../functions/src/trust-safety/reports.ts#L951) | Auth + session via caller | assertStaffPermission, caseAccessDenied | boundary anonymous/missing/revoked |
| `setModerationCaseLegalHold` | [`updateCaseLegalHold`](../functions/src/trust-safety/retention.ts#L179) | Auth + session via caller | assertStaffPermission | boundary anonymous/missing/revoked |
| `moderateStayReview` | [`moderateReview`](../functions/src/trust-safety/review-moderation.ts#L83) | Auth + session via caller | assertStaffPermission | boundary anonymous/missing/revoked |
| `listMyStayReviewModerationDecisions` | [`listMemberReviewDecisions`](../functions/src/trust-safety/review-moderation.ts#L279) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `blockUser` | [`setBlock`](../functions/src/trust/blocking.ts#L59) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `blockRequestParticipant` | [`setBlockRequestParticipant`](../functions/src/trust/blocking.ts#L76) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `unblockUser` | [`removeBlock`](../functions/src/trust/blocking.ts#L134) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
| `listBlockedUsers` | [`listBlocks`](../functions/src/trust/blocking.ts#L164) | Auth + session via caller | No named check identified; inspect handler | boundary anonymous/missing/revoked |
<!-- CALLABLE_MATRIX_END -->

## Earlier local follow-up — 2026-12-08

This section records the prior run; the current recovery status and corrected
callable matrix above supersede its earlier verification and inventory claims.

**Decision: NO-GO for local Phase 6 closure and production readiness.** This
follow-up closes several implementation and test gaps, but the approved
source-based password throttle is still blocked by unverified trusted ingress
and its shared-network cooldown conflict. The complete final session and Rules
suites did not both finish on the final code; no GO is claimed.

### Changes made

- Google credential verification now explicitly requires an allowed Google
  issuer, the configured audience, a non-expired `exp`, a valid `iat`, and a
  nonce matching the one-time challenge. Production verification still uses
  `google-auth-library` `verifyIdToken`, which checks the signature and the
  configured audience. Emulator tests inject synthetic verified claims; they
  are not evidence of live Google popup, audience, issuer, or deployed-provider
  behavior.
- Session cleanup now selects timestamp-valued records oldest-first, observes
  up to 201 records per collection, and conditionally deletes at most 200 per
  collection per invocation. The extra observation indicates whether the
  backlog is larger than one batch. Null/string malformed expiry values are
  excluded rather than deleted or allowed to occupy the eligible page.
  Structured, identifier-free logs report observed/deleted/failed counts,
  oldest eligible age, and whether the backlog exceeds the page. Failed query
  or deletion batches are logged without document IDs and rethrown for
  scheduler retry. Active sessions and `userSecurityState` are not eligible
  for cleanup.
- Firestore listing validation now stages field-shape and authorization checks
  before deeper schema validation using equivalent conditional branches. This
  preserves all existing validation and authorization conditions while
  reducing expression-budget failures on rejected writes. Both Rules copies
  remain identical.

The cleanup schedule remains every five minutes with a 200-delete-per-
collection cap. The theoretical maximum remains 57,600 deletions per
collection per day if every invocation fills and succeeds. The cap and new
bounded backlog indicator do not establish a maximum record-creation rate or
guarantee convergence under sustained higher demand. App-Check-valid
unauthenticated callers can still create challenges without a bounded
admission policy.

### C3 endpoint inventory and C4 build verification

The current source contains 100 callable exports. All 100 appear in the
source barrel and generated runtime barrel. Ninety protected business
callables in 22 modules pass through `assertValidSession`. Two protected
auth/session callables use that helper, one validates equivalent session
state transactionally, and one permits owner-bound idempotent revocation;
the remaining six are
intentional public/bootstrap exceptions: `createAuthChallenge`,
`registerWithPasswordSession`, `signInWithPasswordSession`,
`establishGoogleSession`, `searchPublishedListings`, and
`getPublicListingDetails`. The four other session callables require a valid
session. The six scheduled functions are registered in source and generated
output, including `purgeExpiredSessionRecords` on its five-minute schedule.
This is a source/export inventory, not dynamic invocation of all 94 protected
callables; no dedicated all-endpoint authorization test suite was found, so
C3 has not been declared fully verified.

| Endpoint group | Inventory | Enforcement / evidence |
| --- | --- | --- |
| Public auth bootstrap | 4 callables | Intentionally unauthenticated; challenge, registration, password sign-in and Google establishment validate their own proof/state. |
| Protected auth/session | 4 callables | Password reauthentication and revoke-all use `assertValidSession`; Google reauthentication validates state transactionally, and single-session revocation is owner-bound and idempotent. Full session suite passed 20/20. |
| Protected business callables | 90 callables across 22 modules | Each module contains the shared `assertValidSession` enforcement path; source-to-barrel-to-generated-export inventory matched. Existing module tests are not a dynamic proof for every individual export. |
| Public listing | 2 callables | Intentional public projections only; private listing reads remain denied by Rules and server endpoints. |
| Scheduled/server functions | 6 schedules | Generated runtime includes all source schedules; these are trusted server jobs, not user-callable entry points. |

The isolated Functions compiler output was compared recursively with the
current `functions/lib`; there were no differences. Firebase config and index
JSON parsing, generated JavaScript syntax, Rules parity and `git diff --check`
passed. Generated output was not manually copied.

### Prior verification snapshot — superseded

Only local Auth and Firestore emulators were used with project
`demo-openstay` and loopback endpoints `127.0.0.1:9099` and
`127.0.0.1:8080`; environment credentials were cleared. Each `emulators:exec`
run shut down its emulators. A separate direct Rules attempt was stopped after
the emulator process itself exited with code 143; its timed-out tests are not
counted as results.

| Exact check or command | Result |
| --- | --- |
| `test ! -e /tmp/openstay-phase6-build-check && NODE_OPTIONS=--max-old-space-size=512 ./functions/node_modules/.bin/tsc -p functions/tsconfig.json --outDir /tmp/openstay-phase6-build-check && diff -qr functions/lib /tmp/openstay-phase6-build-check` | Exit 0. Isolated TypeScript build succeeded and generated runtime output matched byte-for-byte by file. |
| Static Node inventory of `functions/src`, `functions/src/index.ts`, `functions/lib/index.js`, and schedule exports | Exit 0. 100/100 callables were exported by source and generated runtime; all 94 protected callables map to the shared guard in their 22 modules. |
| `env -i HOME=/home/codespace PATH=/home/codespace/nvm/current/bin:/home/codespace/java/current/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin XDG_CONFIG_HOME=/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-cli CLOUDSDK_CORE_DISABLE_PROMPTS=1 FIREBASE_CLI_DISABLE_UPDATE_CHECK=1 /home/codespace/nvm/current/bin/firebase emulators:exec --config /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-emulator.json --project demo-openstay --only auth,firestore "node --test --test-concurrency=1 --test-timeout=90000 functions/test/sessions.test.mjs"` | Exit 0; complete final session suite: 20 tests, 20 passed, 0 failed/cancelled/skipped. Includes Google claim/replay, cleanup backlog/race, malformed state, revocation and suspension tests. Expected permission-denied/error logs were emitted by negative-path assertions. |
| `env -i HOME=/home/codespace PATH=/home/codespace/nvm/current/bin:/home/codespace/java/current/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin XDG_CONFIG_HOME=/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-cli CLOUDSDK_CORE_DISABLE_PROMPTS=1 FIREBASE_CLI_DISABLE_UPDATE_CHECK=1 /home/codespace/nvm/current/bin/firebase emulators:exec --config /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-emulator.json --project demo-openstay --only auth,firestore "node --test --test-concurrency=1 --test-timeout=90000 firebase/firestore.rules.test.mjs"` | Exit 1; incomplete. First run printed 70 passed and one test-file worker failure (18.7 s). A second run with Node output redirected to `/tmp/openstay-phase6-rules-suite.log` printed 68 passed and one worker failure (17.9 s); both stopped inside the listing group without an assertion report. Neither is a suite pass. |
| `env -i HOME=/home/codespace PATH=/home/codespace/nvm/current/bin:/home/codespace/java/current/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin XDG_CONFIG_HOME=/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-cli CLOUDSDK_CORE_DISABLE_PROMPTS=1 FIREBASE_CLI_DISABLE_UPDATE_CHECK=1 /home/codespace/nvm/current/bin/firebase emulators:exec --config /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-emulator.json --project demo-openstay --only auth,firestore "node --test --test-concurrency=1 --test-timeout=90000 --test-name-pattern='listing writes enforce owner, eligibility, and lifecycle access' firebase/firestore.rules.test.mjs"` | Exit 0; 17/17 parent/subtests passed. Expected denial logs; no expression-budget warning. |
| `node --test --test-concurrency=1 --test-timeout=90000 --test-name-pattern="Google provider proof rejects wrong issuer\|session cleanup is bounded\|concurrent cleanup cannot delete" functions/test/sessions.test.mjs` | Passed: 3/3 after the final fixture correction. Covers rejected Google claims, >200 eligible cleanup records across invocations, malformed-record preservation, conditional deletion races and observable partial failure. |
| `node --test --test-concurrency=1 --test-timeout=90000 --test-name-pattern="account-wide cutoff\|listing writes enforce owner\|listing creation validates\|listing updates validate" firebase/firestore.rules.test.mjs` | Passed: 116/116 selected tests on the post-refactor Rules, with no 1000-expression-budget warning. |
| Complete Rules suite before the listing refactor | Passed historically: 187/187, but emitted 1000-expression-budget warnings on denied listing writes; superseded by the refactor and not final evidence. |
| Direct complete Rules suite after the standalone emulator exited with code 143 | Interrupted after the unavailable endpoint caused tests to time out; not counted as a Rules result. |
| `cmp firestore.rules firebase/firestore.rules`, JSON parsing of `firebase.json` and `firebase/firestore.indexes.json`, generated JavaScript syntax checks, and `git diff --check` | Passed. |

The post-refactor focused Rules tests and the isolated listing group show the
earlier expression-budget warnings are not reproduced in those paths; the
complete Rules suite remains unverified because its test worker terminated
mid-group. The emulator exit-143 cause is still not established. The cgroup
reported zero OOM events/kills during the investigation. Do not treat either
interrupted Rules run or the stale-emulator direct run as a pass.

### Adversarial scenario status

| # | Threat / code path | Expected secure behavior | Executed result | Remaining limitation |
| --- | --- | --- | --- | --- |
| 1 | Forged forwarded IP header at password sign-in | Never trust caller-controlled forwarding data for throttling. | No source throttle/header parser exists; no exploit path to a source limit was introduced. | Trusted deployed ingress is unverified; throttle remains open. |
| 2 | Malformed or ambiguous IPv4/IPv6 source representation | Normalize trusted addresses consistently or fail closed. | Not locally testable: no source-address limiter/normalizer exists. | Ingress decision and normalization implementation remain open. |
| 3 | Missing/invalid HMAC secret | Reject/disable limiter operation safely; never fall back to raw identity. | Not locally testable: no HMAC throttle or secret binding exists. | Secret provisioning/rotation remains open. |
| 4 | Concurrent failed sign-ins bypassing threshold | Serialize approved rolling-window accounting. | No source threshold exists to exercise; 25 concurrent wrong-password attempts were tested without per-email lockout. | Approved source limiter remains absent. |
| 5 | Successful sign-in shares a network with failures | Preserve legitimate authentication under the approved policy. | Full session suite passed successful sign-in after concurrent failed attempts. | Shared-source cooldown policy is unresolved; no source cooldown exists. |
| 6 | Stolen Google token used with unrelated challenge | Bind token, nonce, subject, attempt and user; consume once. | Full session suite passed the unrelated-attempt/UID rejection test. | Verifier tests inject synthetic claims; real provider is unverified. |
| 7 | Wrong Google audience, issuer, signature or nonce | Reject cryptographically invalid or incorrectly bound tokens. | Full session suite passed issuer/audience/expiry/nonce negative claims. | Signature verification is performed by production `verifyIdToken`; it is not proven by the injected verifier test. |
| 8 | Google challenge replay/concurrent consumption | Permit at most one session from a one-time challenge. | Full session suite passed expiry/replay and concurrent-consumption tests. | Live provider and deployed config remain unverified. |
| 9 | Promote browser-session token to remembered session | Session mode must come from the server-bound challenge. | Full session suite passed challenge-bound mode checks. | Synthetic verifier; no live Google integration. |
| 10 | Reuse a revoked session | Reject revoked, expired or cutoff-old sessions. | Full session suite passed session expiry/revocation Rules and callable cases. | Full Rules suite incomplete. |
| 11 | Account-wide revocation with partial session-record updates | Commit canonical cutoff before batches; old sessions remain denied. | Full session suite passed cutoff/partial-batch retry including >500 records. | Production storage behavior unverified. |
| 12 | Suspension races revoke-all/reactivation | Preserve disabled state and monotonic cutoff. | Full session suite passed concurrent suspension/revoke-all and reactivation checks. | Production concurrency unverified. |
| 13 | Malformed or missing security state | Fail closed; do not silently repair or grant access. | Full session suite passed missing/malformed-state and cutoff-consistency tests. | Authorized recovery policy remains open. |
| 14 | Challenge creation exceeds cleanup throughput | Apply defensible admission bound and demonstrate convergence. | Cleanup backlog >200 and multiple invocations were tested; challenge creation itself is unbounded. | Open MEDIUM blocker; no convergence guarantee. |
| 15 | Cleanup races challenge consumption/record renewal | Conditional deletion must not remove a changed record. | Full session suite passed updated-record race and partial-failure tests. | Exact concurrent consumer-vs-cleanup timing not separately exercised. |
| 16 | Stale cleanup selection deletes newer record | Require update-time preconditions; retry failures. | Full session suite passed stale-selection conditional-delete test. | Operational scheduler retry remains unverified. |
| 17 | Direct client access to private security records | Deny client reads/writes. | Focused Rules regression tests passed; the complete run reached earlier private-record groups before its worker failed later. | Full Rules suite incomplete. |
| 18 | Registration account enumeration | Equivalent externally visible outcomes for existing/new addresses. | Not fixed; registration still returns `already-exists` for an existing email. | Open MEDIUM blocker and product-flow decision. |
| 19 | Protected callable/server endpoint bypass | Every protected client entry must enforce a valid session; public exceptions are explicit. | Static inventory matched all 100 source/runtime exports; 90 protected business callables map through 22 guarded modules, plus four protected auth/session callables. | No dynamic test was run for every export; C3 endpoint verification remains partial. |
| 20 | Rules expression-budget exhaustion or auth failure | Preserve authorization while staying within Rules evaluation limits. | Focused post-refactor suite 116/116 and isolated listing suite 17/17 passed without expression-budget warnings. | Complete Rules suite incomplete; no blanket claim. |

### Remaining blockers

- **HIGH — source-HMAC password throttle:** not implemented. The local
  Functions Framework dependency does not establish a trustworthy original
  client source; the deployed ingress topology is unavailable and production
  inspection is prohibited. A pre-verification cooldown can reject a valid
  password behind a shared network, while post-verification accounting cannot
  protect upstream password checks. No forwarding header approximation or
  raw-source persistence was added. The exact unresolved choice is whether
  valid credentials may be delayed/rejected during the approved shared-source
  cooldown, or whether another upstream mechanism is accepted instead.
- **HIGH — real Google provider behavior:** cryptographic verification and
  claim checks are implemented, but no authorized real OAuth client or
  deployed configuration was available. Nonce propagation and live
  sign-in/reauthentication remain unverified.
- **MEDIUM — registration enumeration:** the callable still distinguishes an
  existing email with `already-exists`; an enumeration-resistant flow that
  preserves account creation and recovery was not introduced.
- **MEDIUM — security-state recovery:** protected operations fail closed for
  missing/malformed state and existing race/partial-failure tests pass, but
  an auditable recovery operation cannot be safely designed without an
  approved identity-proof/manual-recovery policy. No permissive repair or
  migration was added.
- **MEDIUM — challenge admission/backlog:** cleanup throughput and backlog
  telemetry are bounded per invocation, but creation rate is not. No
  admission cap was added because there is no verified source limit and no
  approved non-lockout alternative; convergence cannot be guaranteed.
- **MEDIUM — final Rules suite evidence:** the complete final session suite
  passed 20/20, but two complete post-refactor Rules attempts ended with a
  failed test-file worker inside the listing group (68/69 and 70/71 test-runner
  counts). Focused final Rules coverage passed 116/116 and the isolated listing
  group passed 17/17; these do not substitute for the complete suite.
- **MEDIUM — C3 endpoint evidence:** source-to-generated export inventory
  covers all 100 callable exports, with 90 protected business callables in 22
  guarded modules, four protected auth/session callables, and six intentional
  public exceptions. Dynamic authorization was not exercised for every
  export, so C3 remains partially verified.

## Follow-up: bounded cleanup and ingress investigation

Phase 6 remains **NO-GO**. `purgeExpiredSessionRecords` now runs every five
minutes instead of daily, with at most 200 deletions per collection per
invocation. The retention cutoffs are unchanged: challenges must have expired
at least one hour ago, attempt and consumed-token records must be at least
24 hours old, and sessions must have expired at least seven days ago.
Deletes include Firestore `lastUpdateTime` preconditions. If a selected
document changes, its batch fails rather than deleting the changed document;
the error is propagated, and a later scheduled run can retry. Earlier
collection batches can already have committed. Missing update-time metadata
also fails the cleanup rather than issuing an unconditional delete.

The theoretical maximum is 57,600 deletions per collection per day if every
run succeeds and is full. This is a throughput limit, **not** a bound on total
stored documents or protection against a sustained higher creation rate.
Challenge admission and backlog monitoring remain open; the change also
increases scheduled invocation and potential deletion costs. No Firestore TTL
policy has been deployed or assumed.

The local Functions dependency is `firebase-functions` 7.4.0; its callable
implementation forwards the Express request as `rawRequest`. The Functions
Framework is not pinned in the Functions lockfile. Its published
[server source](https://github.com/GoogleCloudPlatform/functions-framework-nodejs/blob/main/src/server.ts)
enables Express `trust proxy` globally; the corresponding
[open issue](https://github.com/GoogleCloudPlatform/functions-framework-nodejs/issues/807)
documents how a client-controlled leftmost forwarding entry can affect
`req.ip`. This confirms that `rawRequest.ip` is not a safe assumption, but
does not identify the version or complete ingress topology of a deployed
service. No deployment or production configuration was inspected. Cloud Run
can have different direct, proxy or load-balancer paths. Selecting a
proxy-appended address requires a verified, enforced ingress topology and a
non-production spoofing test. Until then no header, socket peer, or `req.ip`
is asserted to be the original source.

The source-HMAC throttle and its secret, rotation, rolling-window, cooldown
and shared-network tests are still **not implemented**. The previously
approved requirement to avoid blocking valid credentials conflicts with an
effective pre-verification cooldown. The precise decision remains whether
valid sign-ins may be delayed or rejected during a shared-source cooldown,
or whether provider-side protection is accepted without an application
upstream throttle. General authorization for code changes does not choose
between these outcomes. A trusted ingress and secret provisioning/rotation
design are additional prerequisites.

### Verification in this follow-up

Each test ran separately with an explicit 30-second test timeout (60
seconds for the two larger tests), `JAVA_TOOL_OPTIONS=-Xmx320m`, a clean
environment, and the same loopback-only `demo-openstay` launcher and endpoint
assertions described below. Each completed with the test runner's pass count,
`TEST_COMPLETED`, and normal emulator shutdown. The complete test command
after the endpoint assertion was `node --test --test-timeout=<30000|60000>
--test-name-pattern="<selector>" <test-file>`; the selectors and files are:

| Test file and selector | Result |
| --- | --- |
| `functions/test/sessions.test.mjs`: `session cleanup is bounded` | 1/1 passed; cap, retry, live records and replay-retention boundary. |
| Same: `concurrent cleanup cannot delete` | 1/1 passed; changed challenge, replay and attempt records survive stale selection; partial commits and retry exercised. |
| Same: `session checks and issuance reject inconsistent` | 1/1 passed. |
| Same: `missing or malformed security state fails closed` | 1/1 passed. |
| Same: `Firestore Rules and Cloud Functions enforce per-device` | 1/1 passed across both enforcement layers. |
| Same: `concurrent suspension and revoke-all` | 1/1 passed. |
| Same: `revoke-all cutoff survives partial batches` | 1/1 passed, including more than 500 sessions. |
| Same: `Google session establishment binds provider nonce` | 1/1 passed, including replay checks after cleanup; provider verifier injected. |
| Same: `concurrent Google challenge consumption` | 1/1 passed. |
| Same: `expired Google challenges fail closed` | 1/1 passed. |
| `firebase/firestore.rules.test.mjs`: `Firestore Rules reject missing` | 1/1 passed. |
| Same: `account-wide cutoff denies` | 1/1 passed. |
| Same: `listing writes enforce owner` | 17/17 passed, including the parent and 16 subtests. |

Expected denial tests produced permission-denied logs, including Rules
expression-budget warnings in some denied listing paths; valid listing
creation passed in the selected test. The warnings and broader unrun Rules
suite warrant further investigation rather than a blanket budget claim.
Earlier multi-test runs terminated with SIGTERM/exit 143; their cause remains
unknown and cgroup OOM counters did not report OOM kills. Separately invoked
tests completed on this follow-up; this does not establish why earlier runs
were interrupted. Cooldown, missing-secret, source normalization and
shared-network limiter tests cannot run without an implementation.

## Follow-up: canonical cutoff consistency

The remainder of this report is the earlier evidence snapshot. In this
follow-up, SEC-09 has a local implementation, but remains **partially
verified** until the interrupted broader regression suites complete.
`assertValidSession` now reads the profile alongside the session and
canonical security state, including in transactions. If a profile exists,
its timestamp cutoff must exactly equal the canonical cutoff; an absent
profile remains permitted for first-time bootstrap. Session issuance and
Google reauthentication transactions enforce the same invariant. Missing,
malformed or inconsistent existing profile cutoffs fail closed and need
administrative reconciliation; no real-account reconciliation or migration
was performed. Both Firestore Rules copies apply the same check on
`validSession()` paths.

Verification used only local Auth and Firestore emulators for
`demo-openstay`, on loopback ports 18670 and 18667, respectively. Before
each test the project, both hosts and absence of application credentials were
asserted. The launcher was `firebase emulators:exec --config
/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/sec09-emulator.json
--project demo-openstay --only auth,firestore` with a clean environment and
`JAVA_TOOL_OPTIONS=-Xmx320m`.

| Command or selected test | Result |
| --- | --- |
| `NODE_OPTIONS=--max-old-space-size=640 npm --prefix functions run build -- --outDir /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/sec09-build` | Passed; tracked generated JavaScript matched this isolated build. |
| `node --test --test-timeout=30000 --test-name-pattern="session checks and issuance reject inconsistent" /workspaces/openstay/functions/test/sessions.test.mjs` | Passed 1/1, including transactional checks, sub-millisecond mismatch, sign-in denial and absent-profile bootstrap. |
| `node --test --test-timeout=30000 --test-name-pattern="independent Google reauth events" /workspaces/openstay/functions/test/sessions.test.mjs` | Passed 1/1; inconsistent state is denied without consuming the challenge, and a valid retry succeeds. The Google verifier remains injected. |
| `node --test --test-timeout=30000 --test-name-pattern="Firestore Rules reject missing" /workspaces/openstay/firebase/firestore.rules.test.mjs` | Passed 1/1, including sub-millisecond mismatch, missing or malformed profile cutoff, and absent-profile bootstrap. Expected permission-denied logs occurred for negative tests. |
| Full `node --test --test-concurrency=1 --test-timeout=60000 /workspaces/openstay/functions/test/sessions.test.mjs` and subsequent Rules suite | Interrupted by emulator SIGTERM; one attempt printed three passing tests but no suite completion. The chained Rules suite did not run. |
| Selected Rules tests for hosting requests, conversations and cutoff | One hosting-request test passed, then the Firestore emulator exited 143 before the selected run completed. |

Other attempted emulator runs were also interrupted; a zero exit from the
Firebase CLI without the test completion marker was not treated as success.
The signal source was not established and cgroup OOM counters did not report
an OOM kill. The emulators were stopped. SEC-03, SEC-08 and the other open
findings below are not resolved by this follow-up. In particular, general
approval for fixes does not select between conflicting shared-network
cooldown behaviors or establish a trusted deployed ingress source.

## Decision

**NO-GO for production and for a blanket M1-M6 sign-off.** This is a local,
partial evidence register, not a declaration that all historical requirements
were audited or all defects fixed. The historical
[M5.20 NO-GO](./m5.20-final-m5-phase-completion-and-release-decision.md)
remains unchanged. No production access, deployment, migration, secret
provisioning, Git commit, or release was authorized or performed.

## Credential-abuse policy: not implemented

The approved source limit and the requirement not to block a valid password
conflict in the current callable flow. `signInPasswordSessionHandler` calls
Identity Toolkit to determine whether credentials are valid. A pre-verification
cooldown can stop guesses upstream but necessarily blocks valid credentials on
the same source. Verifying every attempt first allows valid credentials through
but does not throttle the Identity Toolkit password checks; a post-verification
counter is not a credential-stuffing throttle. Concurrent requests make
reservation/serialization necessary as well. The smallest owner decision is
whether valid passwords may be delayed or rejected during a source cooldown,
or whether the cooldown is only post-verification and provider-side controls
are accepted as the upstream protection. Neither alternative has been silently
selected.

The previous application-maintained email counter remains removed; there is no
new source counter, cooldown, HMAC key or expiry process. Consequently the
requested rolling-window, concurrent reservation, shared-network, cooldown,
rotation, secret-failure and cleanup tests cannot pass and were not claimed.
Existing Firebase Auth controls have not been disabled, but their deployed
configuration and behavior were not verified. App Check is enabled by
`functions/src/app-check.ts` outside the Functions emulator; it is not itself
a source rate limiter, and deployed enforcement was not checked.

### Trusted source and secret prerequisites

Firebase Functions v2 is a Cloud Run functions environment. Google documents
`X-Forwarded-For` as a proxy chain, not as an unconditionally trusted client
field. The Functions Framework's
[open trust-proxy issue](https://github.com/GoogleCloudPlatform/functions-framework-nodejs/issues/807)
reports that `req.ip` can select an attacker-supplied leftmost entry; it must
not be treated as trusted without validating the actual deployed framework
and ingress topology. Selecting a proxy-appended chain element also requires
verification of every allowed ingress route, proxies and header semantics;
that configuration is not available from this local workspace. See the
[Cloud Functions header documentation](https://docs.cloud.google.com/functions/docs/reference/headers)
and [Express proxy guidance](https://expressjs.com/en/5x/guide/behind-proxies/).

Any approved implementation must normalize equivalent IPv4/IPv6 addresses
before applying a server-only keyed HMAC, never log or persist the raw source,
and fail closed if the source, trusted ingress, secret, or transactional
storage is unavailable. Firebase's
[secret-parameter documentation](https://firebase.google.com/docs/functions/config-env)
supports binding Secret Manager secrets to individual Functions. Rotation must
preserve active windows and cooldowns across old and new key versions; a simple
immediate key switch would reset allowances. This is a design prerequisite,
not a claim that a key, TTL, source extractor, rotation mechanism, or
rate-limiter was implemented.

## Phase 6 security findings and status

| ID | Original finding | Current status and evidence |
| --- | --- | --- |
| SEC-01 | HIGH: Google challenge promotion | **Partial:** `functions/src/auth/sessions.ts` and `src/app/core/auth/auth.service.ts` bind an OIDC nonce, provider subject, Firebase identity, challenge, client attempt secret and server-selected mode; transactionally consume challenge and provider-token hash. Tests use an injected verifier. Real Google popup nonce propagation, token audience and production configuration remain unverified. |
| SEC-02 | MEDIUM: account-wide revocation gaps | **Local correction:** both Rules copies now require canonical security state and a matching profile cutoff for listing writes and conversation reads; a missing, disabled, malformed or inconsistent canonical record is denied. Account creation only initializes canonical state when no profile exists; existing profiles with missing canonical state fail closed. Reactivation no longer recreates it from a profile. Regression and Rules budget results are recorded below. |
| SEC-03 | MEDIUM: email-targetable lockout | **Open:** the victim-targetable application email limiter was removed, but a safe effective replacement is blocked by the policy choice above and trusted-ingress verification. Firebase's production behavior is unknown. |
| SEC-04 | MEDIUM: revoke-all/suspension race | **Locally tested, not production-verified:** transactional canonical and profile updates precede session batches; partial batch failure preserves cutoff. Reactivation requires matching cutoffs and preserves them. More than 500 sessions, retry and both launch orders have focused emulator tests. |
| SEC-05 | LOW: same-second Google collision | **Locally tested:** distinct synthetic provider-token hashes do not collide at equal `auth_time`; replay is rejected apart from a bounded identical establishment retry. Live provider behavior remains unverified. |

`firebase/storage.rules` remains default-deny; it was not weakened and the
Storage emulator was not started. Registration still distinguishes an
existing email; an enumeration-resistant registration/verification policy
requires an owner decision. This review does not prove complete coverage of
every callable, lifecycle transition or production configuration.

## Milestone traceability

The broad roadmap's **M1-M6** and the later **M5.1-M5.6** audit series are
different. [Phase 0](./phase-0-architecture.md) is marked proposed, not by itself
proof of owner approval. The following conservative statuses are evidence gaps,
not a claim that every implemented feature is defective. GO requires approved
scope provenance, current source and authorization review, privacy/rules,
retention/export/deletion, error/concurrency, focused and integration tests,
documentation, operational dependencies and accessibility evidence.

| Roadmap milestone | Scope and evidence | Gap and status |
| --- | --- | --- |
| M1 Foundation | Angular/Firebase shell, CI, emulator configuration, PWA/theme; [README](../README.md), [roadmap](./phase-0-architecture.md). | Broad closure/approval and human accessibility evidence not established. **NO-GO pending evidence.** |
| M2 Authentication and profiles | Auth, verification, private/public profile boundary, Rules; [Phase 6 session report](./phase-6-session-security-architecture.md). | SEC-01 through SEC-03, legacy-state reconciliation, live provider and integration evidence remain. **NO-GO.** |
| M3 Host management | Optional hosting, listing lifecycle, private consent and owner Rules; [listing architecture](./listings-and-hosting-requests-architecture.md). | README identifies photos and availability calendars as deferred; provider/privacy and deployed Storage evidence are incomplete. Do not invent an upload architecture. **NO-GO pending approved scope and evidence.** |
| M4 Discovery | Public bounded listing discovery, filters and pagination; [README](../README.md). | Date availability, privacy and cost acceptance, and current end-to-end integration evidence not established. **NO-GO pending approved scope and evidence.** |
| M5 Requests and bookings | Request/stay transitions, serialization, messaging, reviews, notifications and dashboards; [Phase 6 review](./phase-6-review-moderation-session-reliability.md). | Full cross-milestone regression, scheduler delivery, operational readiness and broad milestone approval not established. **NO-GO pending evidence.** |
| M6 Trust and launch | Reports, moderation, appeals, retention/export, abuse controls, recovery and release; [M5.3](./m5.3-trust-safety-architecture.md), [M5.6](./m5.6-release-readiness.md). | SEC-01 through SEC-05, staffing, configuration, integration and manual accessibility/recovery remain; M5.20 remains NO-GO. **NO-GO.** |

| Later audit | Approved/current evidence | Remaining gap |
| --- | --- | --- |
| M5.1 | Mutual completion, UTC windows and anonymous rating projection; [review matrix](./phase-6-review-moderation-session-reliability.md). | Standalone report/approval provenance and scheduler delivery not established. |
| M5.2 | Blocking, existing-history preservation and private verification foundations; [review matrix](./phase-6-review-moderation-session-reliability.md). | Standalone report/approval provenance and verification provider remain unresolved. |
| M5.3 | Private reports, five-per-rolling-day cap, staff authorization, restrictions and independent appeals; [architecture](./m5.3-trust-safety-architecture.md). | Deployed Rules/indexes and staffed operations not verified. |
| M5.4 | Opt-in community and text-only publication; [review matrix](./phase-6-review-moderation-session-reliability.md). | Screening is heuristic; policy, deletion/retention and operational evidence remain. |
| M5.5 | Social interactions, privacy boundaries, blocks and default-off notifications; [review matrix](./phase-6-review-moderation-session-reliability.md). | Manual accessibility and production abuse/cost evidence absent. |
| M5.6 | Release, privacy, security, App Check and operational review; [release readiness](./m5.6-release-readiness.md). | Current release controls, deployed configuration, staffing and human checks remain unverified. **NO-GO.** |

The milestone entries identify starting points, not a completed per-feature
source-to-test inventory. Retention, deletion, export, privacy, error and
concurrency guarantees require current end-to-end verification for each
applicable feature before promotion to GO; prior reports alone are not proof.

## Prioritized remaining-work register

| ID | Milestone | Severity | User impact / root cause | Required work and verification | Status / dependency |
| --- | --- | --- | --- | --- | --- |
| SEC-03 | M2/M6 | HIGH | Password guessing is not application-throttled; source pre-throttle conflicts with unconditional valid-password access. | Decide shared-source cooldown behavior, validate trusted ingress, implement HMAC/transactional rolling limit, bounded retention and rotation; test concurrency, failure, shared networks and provider behavior. | Open; owner policy decision and non-production ingress evidence. |
| SEC-01 | M2/M6 | HIGH | Google sign-in may fail or lack proven provider binding if popup nonce/audience assumptions differ. | Validate real provider nonce, subject, audience and legitimate sign-in/reauth; retain fail-closed behavior and replay tests. | Open verification; authorized non-production Google configuration. |
| SEC-06 | M2/M6 | MEDIUM | Existing accounts missing canonical security state fail closed and need recovery. | Design and approve reconciliation that never regresses a cutoff; exercise legacy and failure cases. | Open; owner-approved reconciliation, no migration performed. |
| SEC-07 | M2/M6 | MEDIUM | Registration response can reveal an existing email. | Approve and implement enumeration-resistant registration/verification; compare externally visible responses. | Open; owner policy decision. |
| SEC-08 | M2/M6 | MEDIUM | Unauthenticated App-Check-valid callers can create challenge records; daily cleanup is bounded to 200 per collection and sustained demand can exceed it. | Design bounded admission and cleanup without blocking legitimate users; load and expiry/failure tests. | Open; abuse-control policy and trusted ingress. |
| SEC-09 | M2/M6 | MEDIUM | Canonical-only session checks outside listing/conversation Rules do not check whether an existing profile's cutoff mirror disagrees with canonical state. The canonical cutoff still applies, but the requested blanket fail-closed consistency invariant is not established. | Enforce consistency across affected protected callables and Rules without breaking first-time profile bootstrap or Rules budgets; add legacy, race and regression tests. | Open; an attempted extension was reverted after repeated compiler SIGTERM interruptions prevented verification. Further implementation and verification required. |
| OPS-01 | M1-M6 | HIGH | Deployed Rules, indexes, secrets, App Check, authorization, operational staffing and recovery are unverified. | Separately authorize non-production/deployment checks; verify configuration, incident response and recovery. | Open; outside current authorization. |
| UX-01 | M1-M6 | MEDIUM | Accessibility and device/manual journeys may be impaired despite unit tests. | Perform keyboard, assistive-technology, responsive and end-to-end manual checks; remediate and retest. | Open; human/manual verification. |
| EVID-01 | M1-M6 | MEDIUM | Broad milestone approval, complete feature inventory and cross-milestone regression evidence are incomplete. | Trace approved decisions to current source, Rules, lifecycle and test evidence; resolve defects and obtain sign-off. | Open; historical owner evidence and further verification. |
| FEATURE-01 | M3/M4 | MEDIUM | Photo uploads, availability calendar and date-based discovery are deferred in README. | Confirm approved scope and policies; implement and test only if authorized. | Open; owner scope and media policy. |
| SEC-02 | M2/M6 | MEDIUM | Profile-only Rules could ignore missing/disabled or inconsistent canonical state. | Canonical checks and fail-closed bootstrap/reactivation; verify Rules limits and session races. | Local fix; verification results below. |
| SEC-04 | M2/M6 | MEDIUM | Stale revoke-all writes could overwrite suspension or leave batch gaps. | Verify monotonic transactional cutoff before batches, suspension races and partial retry. | Local fix; production unverified. |
| SEC-05 | M2/M6 | LOW | Same-second Google events formerly collided. | Exercise distinct proofs, exact replay and real provider integration. | Local synthetic fix; real provider unverified. |

## Verification

Tests used an isolated temporary working directory inside the session folder
and the local emulator configuration at
`/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-emulator.json`.
The common launcher, run with `env -i`, was
`/workspaces/openstay/node_modules/.bin/firebase emulators:exec --config /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-emulator.json --project demo-openstay --only auth,firestore`.
The clean environment contained `HOME=/home/codespace`,
`PATH=/home/codespace/nvm/current/bin:/home/codespace/java/current/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin`,
`XDG_CONFIG_HOME=/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-cli`,
`CLOUDSDK_CORE_DISABLE_PROMPTS=1` and `FIREBASE_CLI_DISABLE_UPDATE_CHECK=1`.
Before every test command a Node assertion required `GCLOUD_PROJECT` to be
`demo-openstay`, the Firestore and Auth emulator hosts to be `127.0.0.1:8080`
and `127.0.0.1:9099` respectively, and no
`GOOGLE_APPLICATION_CREDENTIALS` environment variable.
The supplemental data-export and support runs used the repository's
`firebase.json` with `--only auth,firestore` and a fresh emulator instance per
runtime test file; their environment guard additionally checked loopback
endpoints, `demo-openstay`, and the absence of Firebase/Google credentials.

| Exact test or check command | Outcome |
| --- | --- |
| `npm --prefix functions run build` | Passed after the current Functions edits. |
| `NODE_OPTIONS=--max-old-space-size=768 ./node_modules/.bin/tsc -p tsconfig.app.json --noEmit && NODE_OPTIONS=--max-old-space-size=768 ./node_modules/.bin/tsc -p tsconfig.spec.json --noEmit` | Passed; Angular sources were not subsequently changed. |
| `./node_modules/.bin/ng test --watch=false --isolate --include=app/core/auth/auth-session-policy.spec.ts --include=app/core/auth/auth.service.spec.ts --include=app/core/errors/backend-error-message.spec.ts` | Passed: 3 files, 26 tests; before this task's backend-only edits. |
| `node --test --test-concurrency=1 --test-name-pattern="reactivation rejects" /workspaces/openstay/functions/test/sessions.test.mjs` | Passed: 1/1 against the final Functions build. |
| `node --test --test-concurrency=1 --test-name-pattern="missing or malformed security state\|adversarial audit: wrong-password\|concurrent suspension and revoke-all" /workspaces/openstay/functions/test/sessions.test.mjs` | Passed: 3/3 against the final Functions build. Covers fail-closed missing state, idempotency, cleanup and concurrent suspension/revocation. |
| `node --test --test-concurrency=1 --test-name-pattern="account-wide cutoff\|conversation and notification\|conversation reads can fall back" /workspaces/openstay/firebase/firestore.rules.test.mjs` | Passed: 3/3 with the final Rules. Covers canonical mismatch/absence/disabled denial and valid participant access. |
| `node --test --test-concurrency=1 --test-name-pattern="account-wide cutoff\|conversation and notification\|conversation reads can fall back\|listing writes enforce owner\|listing creation validates\|listing updates validate\|Firestore Rules reject missing" /workspaces/openstay/firebase/firestore.rules.test.mjs` | Earlier attempt: 117/119 passed, with two conversation tests failing due to Rules access limits. The conversation implementation was subsequently optimized and all three selected conversation/cutoff tests passed as above; the listing Rules did not change afterward. A subsequent combined rerun was interrupted when the Firestore emulator exited with code 143, so a final combined pass is **not** claimed. |
| `node --test --test-concurrency=1 --test-reporter=dot /workspaces/openstay/functions/test/sessions.test.mjs` | An earlier 16-test run passed before the final idempotency and mismatch edits. Two later full/combined attempts were interrupted by SIGTERM and did not report completed test counts, even when the emulator CLI returned zero; only the four separately selected final-build tests above are claimed. |
| `node --test --test-concurrency=1 --test-reporter=dot --test-name-pattern="listing writes enforce owner\|listing creation validates\|listing updates validate\|Firestore Rules reject missing" /workspaces/openstay/firebase/firestore.rules.test.mjs` | Interrupted: Firestore emulator exited with code 143; no complete result is claimed. |
| `cmp firestore.rules firebase/firestore.rules` and `git diff --check` | Passed. |
| `./functions/node_modules/.bin/tsc -p functions/tsconfig.json --outDir <isolated-session-directory>` followed by byte comparisons for each `git ls-files 'functions/lib/*.js'` | Passed: all tracked generated Functions JavaScript matched the isolated build. |
| `node -e "for (const path of ['firebase.json','firebase/firestore.indexes.json','functions/package.json']) {JSON.parse(require('node:fs').readFileSync(path,'utf8')); console.log(path + ': valid JSON')}"` | Passed JSON parsing only; this does not verify deployed indexes or configuration. |

An earlier combined build/typecheck was terminated with exit 143; sequential
memory-capped typechecks passed afterward. A later attempted SEC-09 extension
also encountered three compiler exit-143 interruptions; its unverified source
and test edits were removed, and the ignored generated session module was
restored from the preceding successful isolated build. The compiler and
emulator exit-143/SIGTERM cause was not established; cgroup OOM counters did
not report an OOM kill. No
production build, full project suite, Storage or Hosting emulator, live Google
test, deployment, cross-milestone integration run, or manual accessibility
review was performed. These results do not establish production readiness.

## Final worktree inventory

The final worktree retains all existing changes and has no staged files. It
contains 16 modified tracked paths and one untracked regression test:

- `README.md`
- `docs/phase-6-consolidated-go-gap-report-2026-12-08.md`
- `docs/phase-6-session-security-architecture.md`
- `firebase/firestore.rules`, `firestore.rules`
- `functions/src/auth/sessions.ts`
- `functions/test/helpers/session-fixture.mjs`
- `functions/test/host-participation.test.mjs`
- `functions/test/listing-lifecycle.test.mjs`
- `functions/test/member-support.spec.mjs`
- `functions/test/sessions.test.mjs`
- `functions/test/support-case-management.spec.mjs`
- `functions/test/support-contention-runtime.test.mjs`
- `functions/test/support-firestore-runtime.test.mjs`
- `functions/test/trust-safety-policy.test.mjs`
- `functions/test/trust-safety-retention.test.mjs`
- Untracked: `functions/test/callable-session-boundary.test.mjs`

No commit, push, deployment, migration, production access, or branch change
occurred. Local Auth and Firestore emulator processes were stopped after their
test runs.

## Current continuation — build verification and deployment package

This section is authoritative for the continuation after the 24/24 session
and 187/187 Firestore Rules results were established. Those emulator suites
were not rerun because no Functions or Rules source changed in this
continuation.

### Current implementation and verification classification

| Obligation | Classification | Current disposition |
| --- | --- | --- |
| M5.1–M5.5 behavior (stay completion/reviews, trust, moderation, community and social paths) | **Fixed and locally verified for exercised behavior** | Current hosting/trust/community suite evidence remains 185/185, callable boundary 282/282, and Firestore Rules 187/187. This is not a blanket milestone/release approval; deferred policy, accessibility and production operations remain open. |
| M5.6 release readiness | **Genuine release blocker** | Historical NO-GO remains; production controls and operational evidence are not established. |
| M5.7 account lifecycle/deletion | **Fixed and locally verified for exercised behavior** | Local account lifecycle cases are included in the hosting regression evidence; privacy/legal retention, legacy-case linkage and production execution are not established. |
| M5.8 export/portability | **Fixed and locally verified for exercised behavior** | Local data-export suite 8/8; policy-bound categories/retention and production behavior remain unverified. |
| M5.9 moderation/appeals | **Fixed and locally verified for exercised behavior** | Local suite covers the implemented flows; Super Admin recovery and production staffing remain open/deferred. |
| M5.10 hosting/traveler integration | **Fixed and locally verified for exercised behavior** | Hosting regression suite passes; human accessibility and production integration remain unverified. |
| M5.11 reliability/member experience | **Partially verified** | Session/cache behavior has local tests; documented UX/manual and cross-device evidence remains outstanding. |
| M5.12–M5.14 support governance/case management | **Fixed locally for approved scope; remaining owner decisions** | Support unit 36/36, Firestore runtime 3/3, contention 2/2; deferred legal holds, exceptional access, de-identification and staffing are not approved or operationally verified. |
| M5.15–M5.17 integration and release gates | **Genuine release blocker** | Assessment and local checks do not close production, accessibility, owner approval, recovery or operations gates. |
| M5.18–M5.19A decisions and approved policy work | **Partially implemented; explicit decisions remain** | Approved local changes are retained. The report's milestone matrix documents remaining profile-screening limitations, proposals/deferred policies and external integration evidence. |
| M5.20 | **Historical NO-GO preserved** | No new evidence or authorization supersedes its decision. |
| Phase 6/M6 session/Rules regression | **Fixed and locally verified** | Current complete session 24/24 and Rules 187/187 passes are accepted as verified; no rerun occurred in this continuation. |
| Google ID-token cryptographic verification | **Requires external provider verification** | Production source calls `OAuth2Client.verifyIdToken` and binds verified claims to challenge/identity. No live Google client/provider exchange was performed; mocked tests are not production proof. |
| Effective upstream password-source throttle | **Genuine implementation/infrastructure blocker** | The source-HMAC counter follows failed Identity Toolkit verification. Trusted ingress and direct-origin protection are absent. Do not label the approved throttle effective. |
| Registration enumeration | **Requires an explicit owner decision** | Existing email still returns `already-exists`; no alternate registration/recovery experience was approved. |
| Missing/malformed security-state recovery | **Requires an explicit owner decision** | Access fails closed; no authorized, auditable operator recovery authority/path exists. |
| Challenge admission and cleanup | **Fixed and locally verified within configured bounds; production convergence requires infrastructure verification** | Admission/cleanup limits and backlog reporting have local tests. Sustained production throughput is not established. |
| Callable authorization | **Fixed and locally verified for tested boundaries; residual integration evidence remains** | Boundary suite 282/282 probes unauthenticated, missing, and revoked sessions. Every endpoint's valid-user role/ownership path and production transport/App Check are not dynamically exercised. |
| Angular type checking/configuration | **Fixed and locally verified** | App/spec `npm run typecheck` passed; `npm run test:config` passed 12/12. |
| Functions build/output parity/syntax | **Fixed and locally verified** | Standalone Functions build passed; isolated fresh-output parity and all generated JavaScript syntax checks passed. The parallel parity attempt exited 143 and was rerun successfully in isolation. |
| Full Angular application build | **Genuine verification blocker** | An isolated build with one worker and a 1 GiB Node heap exited 143 (`Terminated`) without compiler diagnostics. The signal source remains undetermined; no build pass is claimed. |
| Production Firebase, App Check, IAM, indexes, GitHub protection, monitoring and rollback | **Requires production configuration/external verification** | Not accessed or changed; detailed steps and non-secret configuration inventory are in the [deployment runbook](./production-deployment-runbook.md). |
| Legacy-session cutover/member communications | **Requires an explicit owner decision** | Sessionless legacy tokens fail closed; no safe automatic promotion exists. Forced reauthentication and communication timing/support ownership need explicit approval. |

### Exact continuation commands and outcomes

| Command | Exit / result |
| --- | --- |
| `npm --prefix functions run build` | **0; passed.** |
| `npm run typecheck` | **0; passed** for Angular app and spec TypeScript projects. |
| `npm run test:config` | **0; 12 passed, 0 failed/cancelled/skipped.** |
| `test ! -e /tmp/openstay-functions-parity-final-20261208 && ./functions/node_modules/.bin/tsc -p functions/tsconfig.json --outDir /tmp/openstay-functions-parity-final-20261208 && diff -qr functions/lib /tmp/openstay-functions-parity-final-20261208` | **0; passed** when run alone; no generated-output differences. |
| `NG_BUILD_MAX_WORKERS=1 NODE_OPTIONS=--max-old-space-size=1024 FIREBASE_CONFIG_TARGET=preview FIREBASE_API_KEY=test-api-key FIREBASE_AUTH_DOMAIN=demo-openstay.example.test FIREBASE_PROJECT_ID=demo-openstay FIREBASE_FIRESTORE_DATABASE_ID=test-database FIREBASE_STORAGE_BUCKET=demo-openstay.example.test FIREBASE_MESSAGING_SENDER_ID=123456789 FIREBASE_APP_ID=test-app-id APP_CHECK_SITE_KEY=test-site-key npm run build -- --configuration development --output-path /tmp/openstay-angular-final-20261208 --no-progress` | **143; incomplete.** Isolated attempt printed `Terminated` with no compiler diagnostic. Available memory was 1.5 GiB, cgroup memory limit was unset, and OOM counters were zero. No Angular build pass is claimed. |
| `cmp -s firestore.rules firebase/firestore.rules`; JSON parse of `firebase.json` and `firebase/firestore.indexes.json`; generated JS `node --check`; `git diff --check` | **Passed** in final checks. |

The full session and Rules suites remain the accepted prior results (24/24
and 187/187). No emulator was started for this continuation. The ignored
Firebase client config was generated from the existing local environment;
the temporary parity output was created only for comparison and removed
afterward. No tracked or untracked pre-existing work was discarded.

The [production deployment runbook](./production-deployment-runbook.md)
provides Firebase project/provider setup, secret handling, least-privilege
IAM, App Check rollout, Rules/index commands, GitHub approvals, validation,
smoke testing, monitoring, rollback, and legacy-session member-communication
requirements. It is preparation only; production release remains **NO-GO**.

## Remediation: `AUTH_SESSION_METADATA_INVALID` shown at password sign-in

### Confirmed vs unresolved

**Confirmed (from source):**
- The string was only thrown in `src/app/core/auth/auth.service.ts`. Before this change it was a plain `Error` whose message was the code, so `getErrorMessage` (which only matched `.code`) showed it raw.
- A browser storage failure and invalid server metadata were indistinguishable, and a Firebase user could stay signed in without stored metadata.
- The Functions response (`customToken`, `sessionId`, `mode`, `createdAtMs`, `expiresAtMs`, Unix ms) matches the client contract locally. The 8h/30d lifetimes match `auth-session-policy.ts`. The shape has not changed since `a098a72`.

**Unresolved (live trigger NOT identified):**
1. Browser storage blocked or full.
2. Frontend/Functions version mismatch. `deploy.yml` `build_and_deploy` is disabled (`if: false`), so Hosting and Functions are deployed out-of-band and can differ. The live frontend version is not recorded in the repo.
3. Missing or failed Firebase app initialization.

The live defect is **not** claimed fixed. The new diagnostics identify the trigger on the next live occurrence.

### Fix
- Typed `AuthSessionError` (`code`, internal `reason`, `cleanup`), mapped to a friendly message.
- The response is validated strictly **before** `signInWithCustomToken`: shape, 64-hex sid, mode equals the requested mode, safe-integer timestamps, expiry after creation, `expiresAt` exactly equal to `createAuthSessionMetadata(...)`, and not already expired. Nothing is coerced.
- Storage failures are a separate reason from invalid metadata.

### Cleanup guarantees and limits
- Revocation uses `revokeCurrentSession`, which revokes the session named by the server-verified token `sid` claim, checks the session belongs to the caller, and ignores client data. The client never sends the response `sessionId`.
- On validation failure after issuance, a non-empty `customToken` is exchanged only to prove and revoke the session bound to that server-signed token, then the user is signed out. The same applies to sid-claim mismatch and storage failure. The bound session is the exact server-issued one.
- `cleanup` is `revoked`, `revoke-failed` or `not-attempted`. Local sign-out always happens.
- Limits: if the revoke call fails (e.g. offline), the server session remains until expiry or revoke-all. If the response has no usable `customToken`, the session cannot be reached and expires on schedule. Expiry is not treated as immediate revocation.
- Firestore rules are unchanged.

### Diagnostics (no email, password, tokens, raw sid or attempt id)
- `[auth] session setup rejected` `{operation, reason, cleanup, correlationId}`. Reasons cover missing app, functions init failure, invalid response shape, invalid session id, mode mismatch, timestamp/lifetime mismatch, already expired, sid claim mismatch and storage failure.
- `[auth] session callable failed` `{operation, code, correlationId}` for transport/backend errors.
- `correlationId` = first 16 hex of `sha256("correlation:"+attemptId)`, computed identically in `functions/src/auth/sessions.ts`. The backend logs `Session issued.` / `Session issuance rejected.` with `{operation, mode|code, correlationId}`.

### Tests
- `auth.service.spec.ts`: 55/55. The auth and authentication specs together: 6 files, 89/89 (`--isolate`).
- New cases: sid-claim mismatch (response sid differs from token sid) revokes via an empty payload and never sends the response sid. A failed revoke gives `revoke-failed`. Invalid responses are cleaned up. Callable failure logs are correlatable and leak nothing.
- Functions emulator (`demo-openstay`, isolated ports): `sessions.test.mjs` 26/26, including the correlation vector and "revoke only the verified-token session" (other members and a client `sessionId` cannot redirect revocation).
- `tsc` app and spec projects pass. `npm --prefix functions run build` passes. `git diff --check` is clean.

### Required production components and order
Hosting only deploys the frontend. For a compatible release:
1. Firestore rules and indexes (unchanged by this fix; deploy only if they are behind).
2. Cloud Functions (adds correlation logging; the response contract is unchanged).
3. Firebase Hosting (the new client).

Older frontends work with the new Functions. Missing callables would yield `functions/not-found`, not this error. Production config that could produce related callable failures (not this exact string): the App Check site key, `OPENSTAY_SOURCE_HMAC_SECRET`, and the Functions runtime service-account IAM. These were not inspected (no production access).

### Post-deployment verification
1. Sign in with "Remember this device" unchecked, then checked. Both should succeed, with metadata in `sessionStorage` and `localStorage` respectively.
2. If the error appears, read the console `[auth] session setup rejected` or `session callable failed` line for the reason and `correlationId`.
3. Match the `correlationId` to the Cloud Functions log `Session issued.` or `Session issuance rejected.`.
4. Confirm that no `userSessions` record remains active for a failed attempt, and that sign-out and revoke-all clear metadata.
