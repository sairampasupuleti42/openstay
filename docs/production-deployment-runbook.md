# Openstay production deployment runbook

**Status:** Preparation only. Production is **NO-GO** and deployment is not
authorized. No production resource should be accessed or changed by following
this document until the release owner has explicitly approved the release.

This runbook describes the repository's current Firebase project, database,
Functions configuration, blocked GitHub deployment workflow, and session
cutover risk. It contains no credentials. It does not treat local emulator
results as production evidence.

## 1. Release gates and target

| Item | Required value / status |
| --- | --- |
| Firebase project ID | `open-stay` |
| Firestore database ID | `ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8` |
| Functions region | `us-central1` |
| Production workflow | `.github/workflows/deploy.yml`; the `build_and_deploy` job is intentionally disabled with `if: false` |
| Production deployment scope | Currently frozen; when explicitly re-enabled, the workflow deploys Firestore Rules, indexes, Functions, and Hosting |
| Local integration project | `demo-openstay`; Auth and Firestore emulators only |

Do not proceed until the release owner records approval, the open
implementation/policy blockers in the [consolidated Phase 6 report](./phase-6-consolidated-go-gap-report-2026-12-08.md)
are closed or explicitly accepted through the project's decision process, and
the production environment protections below have been verified by an
independent reviewer.

## 2. Firebase project and application prerequisites

1. In Firebase Console, confirm project `open-stay` and the Firestore
   database ID above, region, billing budget, and authorized project owners.
   Enable the Authentication, Cloud Functions, Firestore, Secret Manager,
   Cloud Scheduler, Cloud Run, and App Check services required by the deployed
   resources.
2. Register the production Firebase Web App. Configure the repository's
   required web values as protected GitHub **variables**:
   `FIREBASE_API_KEY`, `FIREBASE_AUTH_DOMAIN`, `FIREBASE_PROJECT_ID`,
   `FIREBASE_FIRESTORE_DATABASE_ID`, `FIREBASE_STORAGE_BUCKET`,
   `FIREBASE_MESSAGING_SENDER_ID`, `FIREBASE_APP_ID`, and
   `APP_CHECK_SITE_KEY`. `FIREBASE_MEASUREMENT_ID` is optional.
3. Configure only approved production web domains in Firebase Authentication
   authorized domains. Confirm HTTPS, DNS, Firebase Hosting domain mapping,
   and the final public origin before enabling providers.
4. Do not copy production configuration into tracked files or a local
   `.env`. The generated `src/environments/firebase-config.generated.ts` is
   ignored. The client API key and App Check site key are public identifiers,
   not server secrets; apply provider/API restrictions and keep private
   credentials out of the web bundle.

## 3. Authentication providers and Functions configuration

### Email/password

- Enable Email/Password in Firebase Authentication.
- Verify email confirmation, password reset, and account-recovery flows from
  the production domain using controlled test accounts before launch.
- Review email-enumeration behavior: the current registration callable
  returns `already-exists` for an existing address. Firebase's enumeration
  protection does not by itself make that sign-up response equivalent to a
  new-account response. This remains an implementation/policy blocker; do not
  represent the endpoint as enumeration-resistant.

### Password account creation and sign-in

Password registration and sign-in are verified by the Functions runtime through
Firebase Identity Toolkit. If either operation returns
`Authentication service configuration is incomplete.`, check that
`OPENSTAY_FIREBASE_WEB_API_KEY` is configured for the production Functions runtime:

1. In Firebase Console for project `open-stay`, open **Project settings →
   General** and copy the Web app's API key. Confirm **Authentication →
   Sign-in method → Email/Password** is enabled.
2. Put the key in the ignored `functions/.env.open-stay` project environment
   file as `OPENSTAY_FIREBASE_WEB_API_KEY=...`. Do not add it to the Angular app's
   environment file, commit it, or print its value in logs or shell history.
   This is a Firebase Web API key, not the Functions HMAC secret. Restrict its
   API usage to the Firebase APIs required by Openstay, including Identity
   Toolkit; do not add an application restriction that blocks the Functions
   server-to-server Identity Toolkit request.
3. Redeploy the Functions to load the runtime configuration:
   `firebase deploy --only functions --project open-stay`.
4. Retry account creation and sign-in with a controlled account. If the key is
   present and the error persists, verify the key belongs to `open-stay`, the
   Identity Toolkit API is available, and Email/Password is enabled.

The password session callables cannot authenticate users without this runtime
configuration.

### Google

1. Create or select a Google OAuth **Web application** client for the
   production web origin. Configure its authorized JavaScript origins and
   Firebase Auth handler redirect URI, normally
   `https://<production-auth-domain>/__/auth/handler`.
2. Configure Google as an enabled sign-in provider in Firebase Authentication
   and enter the matching client ID and client secret in the Firebase
   provider configuration. Do not put the OAuth client secret in source
   control, this runbook, a browser variable, or a committed environment file.
3. Set `GOOGLE_OAUTH_CLIENT_ID` for the Functions runtime to the same client
   ID whose audience appears in the Google ID token. The production server
   path calls `OAuth2Client.verifyIdToken` and checks issuer, audience,
   expiration/issue time, nonce, challenge, and Firebase identity binding.
   The local injected-verifier tests do not replace a real signed-token
   provider smoke test.
4. Exercise fresh sign-in and reauthentication with controlled accounts,
   including rejection of wrong-audience, stale, replayed, and
   identity-mismatched proofs. Do not log or retain bearer tokens.

`GOOGLE_OAUTH_CLIENT_ID` is also a Functions runtime configuration value, not
the HMAC signing secret. If using the Firebase CLI project env file, place it
in the ignored `functions/.env.open-stay` with `ENABLE_APP_CHECK=true`, verify
its permissions and ignore status, and never copy actual values into
documentation, tracked files, or command transcripts. Do not put secret values
in this file.

### Functions secret and service-account IAM

The only Firebase Functions Secret Manager secret declared in the session
module is `OPENSTAY_SOURCE_HMAC_SECRET`. It must be generated with a
cryptographically secure generator, contain at least 32 random bytes, and be
entered through the interactive Secret Manager prompt:

```sh
firebase functions:secrets:set OPENSTAY_SOURCE_HMAC_SECRET --project open-stay
```

Never pass the secret as a command-line argument, environment literal,
workflow output, or source file. Limit Secret Manager access to the Functions
runtime identity and rotate it under an approved procedure. The callable
bindings currently apply to password sign-in and password reauthentication;
verify this against source before any future change.

**Important blocker:** setting this secret does not implement the approved
upstream password-attempt throttle. The current counter is written only after
Identity Toolkit rejects the password. A separately designed, tested trusted
ingress is required before claiming that password verification is throttled.
It must derive the source from trusted transport metadata, overwrite
caller-supplied headers, sign the exact attestation format consumed by
`functions/src/auth/sessions.ts`, and prevent direct origin bypass. The
attestation uses:

- `x-openstay-verified-client-ip`
- `x-openstay-ingress-timestamp-ms`
- `x-openstay-ingress-signature`
- HMAC-SHA256 payload
  `openstay-trusted-ingress-v1:<timestamp-ms>:<normalized-ip>`

The signature timestamp is accepted only within the configured 60-second
freshness window. Do not treat caller-provided `X-Forwarded-For` or the
current post-verification counter as a substitute. The ingress and origin
restriction do not exist in this repository's deployed configuration.

Identify the deployed Functions runtime service account and grant only
resource-scoped permissions required by the implementation:

| Permission | Scope / purpose |
| --- | --- |
| `roles/datastore.user` | Target Firestore database access for Functions |
| `roles/firebaseauth.admin` | Required Admin Auth user operations |
| `roles/secretmanager.secretAccessor` | Only the `OPENSTAY_SOURCE_HMAC_SECRET` secret, on the runtime identity |
| `roles/iam.serviceAccountTokenCreator` | The runtime service account on the identity used to sign Firebase custom tokens (`createCustomToken` / `signBlob`) |

Do not grant project Owner/Editor as a shortcut. Verify Cloud Scheduler and
Google-managed service-agent permissions separately; deployment identity
permissions and runtime identity permissions are distinct. Confirm the
custom-token signing permission with a controlled staging sign-in, not by
printing credentials or private keys.

## 4. App Check sequence

1. Create a reCAPTCHA Enterprise web key restricted to the production web
   domains. Register it with App Check for the production Firebase Web App.
2. Store the public site key as the protected `APP_CHECK_SITE_KEY` Actions
   variable and confirm the generated client config uses the intended
   production target. Do not place an App Check debug token in production.
3. In a separate staging environment, verify valid tokens from supported
   browser flows and review App Check metrics before enforcement.
4. The production client build enables App Check, and the Functions deployment
   sets `ENABLE_APP_CHECK=true` (emulator calls are exempt). Do not run the
   production deployment until valid-client traffic has been verified and an
   owner approves enforcement. Enable Firebase console enforcement for
   Firestore or Authentication only after their configured clients have been
   verified. Monitor rejection rates immediately after each enforcement step.
5. Storage rules deny client access and there is no approved media access
   design in this release. Do not loosen Storage Rules or enable a new media
   path as part of deployment.

The production client initializes App Check and Functions enforcement is
enabled through `ENABLE_APP_CHECK=true` outside the emulator. Before
deployment, configure a valid reCAPTCHA Enterprise site key and verify
successful token issuance from supported browsers. If a configured client
cannot obtain a token, the browser logs `[auth] app verification failed` with
an allowlisted error code and, when available, the token exchange HTTP status.
Do not collect the token or request headers. Check the App Check web app
registration, reCAPTCHA Enterprise key, and authorized origins. A callable
log with `app: MISSING` and HTTP 401 indicates rejection before the handler;
check the deployed enforcement setting and client token configuration.

## 5. Firestore Rules and indexes

Before any authorized production deployment:

```sh
cmp -s firestore.rules firebase/firestore.rules
node -e "JSON.parse(require('node:fs').readFileSync('firebase.json','utf8')); JSON.parse(require('node:fs').readFileSync('firebase/firestore.indexes.json','utf8'))"
```

Deploy only after independent Rules/index review and release approval:

```sh
firebase deploy --only firestore:rules,firestore:indexes --project open-stay
```

Verify index build state in Firebase Console or with:

```sh
gcloud firestore indexes composite list \
  --database=ai-studio-openstay-20290013-588c-471b-a107-af926b068fd8 \
  --project=open-stay
```

Do not run either production command as part of local verification. Preserve
the byte-identical root `firestore.rules` copy and deployed
`firebase/firestore.rules` copy together.

## 6. GitHub Actions protection and deployment scope

Before a future enablement:

1. Protect `main` with required CI checks and prohibit force-push/deletion.
2. Create the GitHub Actions environment named `production`, restrict
   deployment branches to `main`, require independent reviewer approval,
   prevent self-review and bypass, and review who can administer the
   environment.
3. Add the required Firebase web configuration as environment-scoped
   variables. Add one valid service-account JSON secret under the supported
   name: `FIREBASE_SERVICE_ACCOUNT_OPENSTAY_A011A`,
   `FIREBASE_SERVICE_ACCOUNT_OPENSTAY`, or `FIREBASE_SERVICE_ACCOUNT`.
   The service account must belong to `open-stay` and have minimum deployment
   permissions. Validate it in the protected job with
   `node scripts/validate-firebase-deployment.mjs`.
4. Independently review any source change that enables
   `.github/workflows/deploy.yml`. The current production job is intentionally
   blocked. When re-enabled, the workflow deploys Firestore Rules, indexes,
   Functions, and Hosting; review the complete release scope and safeguards
   before approval.
5. Keep workflow permissions minimal, pin/review third-party actions, retain
   protected environment approvals, and ensure the CI verification job cannot
   access production secrets.

`npm run deploy` verifies locally (`predeploy`), then deploys in the compatible
order: Firestore rules and indexes, Cloud Functions, then Hosting (also
available as `deploy:rules`, `deploy:functions`, `deploy:hosting`). It targets
`open-stay`; do not run it without separate authorization.

## 7. Pre-deployment validation

Run these checks in a clean, reviewed change set with production deploy
credentials absent from the verification job:

```sh
npm run config:firebase
npm run typecheck
npm run test:config
npm --prefix functions run build
npm run build
cmp -s firestore.rules firebase/firestore.rules
node -e "JSON.parse(require('node:fs').readFileSync('firebase.json','utf8')); JSON.parse(require('node:fs').readFileSync('firebase/firestore.indexes.json','utf8'))"
find functions/lib -type f -name '*.js' -print0 | xargs -0 -r -n1 node --check
git diff --check
```

For emulator-only verification use `demo-openstay`, loopback Auth and
Firestore endpoints, and no production credential variables. Do not start
Storage or Hosting emulators for this verification scope. The session and
Rules suites are separate:

```sh
firebase emulators:exec --only auth,firestore --project demo-openstay \
  "node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 functions/test/sessions.test.mjs"

firebase emulators:exec --only auth,firestore --project demo-openstay \
  "node --test --test-isolation=none --test-concurrency=1 --test-timeout=90000 firebase/firestore.rules.test.mjs"
```

These commands are future release-check guidance, not a request to repeat the
already-passing suites in the current worktree. Confirm emulator host
listeners are loopback and `GCLOUD_PROJECT=demo-openstay`; never use
production credentials for emulator tests.

## 8. Legacy-session transition and member communications

Current protected Functions and Rules require the server-issued `sid` binding.
Legacy Firebase sessions without that claim are rejected; there is no safe
automatic migration that may classify an old session as remembered or extend
its deadline.

Before production cutover, the owner must explicitly approve the forced
reauthentication impact and the member communication plan. Do not introduce a
grace path for sessionless tokens: it would reopen the authorization bypass.
The approved client policy remains browser-session by default, explicit
remembered-device opt-in, eight-hour maximum for browser sessions, and
30-day maximum for remembered sessions.

The release communication should, before cutover:

- Explain that members may be signed out on all devices and need to sign in
  again; do not promise existing sessions will be preserved.
- State that the change does not delete accounts or booking/history data.
- Give a clear reauthentication path for email/password and Google, email
  verification/password recovery guidance, and an accessible support route.
- Advise members to save unfinished form content and identify the expected
  release window and service impact.
- Describe what happens to restricted, suspended, deletion-pending, and
  unverified accounts without promising that reauthentication overrides
  account restrictions.
- Prepare support macros and incident escalation for login failures, App
  Check rejection, and account recovery. Avoid collecting passwords, tokens,
  or unnecessary identity documents.

Test the communication and recovery path with synthetic accounts in staging.
Keep old clients fail-closed. Do not migrate, rewrite, extend, or bulk-revoke
real member sessions as part of local work.

## 9. Post-deployment smoke tests, monitoring, and rollback

Only after explicit deployment authorization, use controlled accounts and
the production app to verify:

- Email/password registration, verification, sign-in, reset, and reauth;
- Google sign-in and reauth with a real provider-signed token;
- session claim issuance, browser default, explicit remembered opt-in,
  expiry, individual revocation, account-wide revocation, suspension, and
  reactivation;
- App Check accepted/rejected behavior and protected callable rejection
  without valid auth/session;
- public listing projection and representative owner/staff authorization;
- Firestore composite-index readiness and scheduled-function execution.

Do not perform destructive account deletion, data migration, or testing on
real member records. Use designated test accounts and approved staging first.

Assign named responders and alert thresholds for Functions error rate and
latency, Auth abuse/rejections, App Check failures, scheduler failures and
cleanup backlog, Firestore capacity/cost, billing budgets, and deployment
health. Confirm logs exclude raw source addresses, credentials, bearer
tokens, and private member content. Exercise backup restore and incident
communications in staging before launch.

Rollback is a security decision, not just a traffic operation:

- Hosting can be rolled back through Firebase Console Hosting release
  history, after verifying the prior bundle remains compatible with current
  Functions and Rules.
- For a second-generation Function, identify and validate the known-good
  revision in staging before changing traffic. Example only:

  ```sh
  gcloud run revisions list --service=FUNCTION_NAME \
    --region=us-central1 --project=open-stay
  gcloud run services update-traffic FUNCTION_NAME \
    --to-revisions=KNOWN_GOOD_REVISION=100 \
    --region=us-central1 --project=open-stay
  ```

- Do **not** roll Firestore Rules or Functions back to a revision that accepts
  legacy sessionless tokens or removes authorization checks. Such a rollback
  reopens the session bypass. Prefer a forward fix while retaining fail-closed
  access. Any emergency exception requires explicit owner risk acceptance and
  a separate release decision.
- After a rollback, verify traffic targets, callable/App Check behavior,
  scheduler health, Rules/index state, alerts, and member communications.

## 10. Current readiness classification

| Requirement | Classification | Evidence / remaining work |
| --- | --- | --- |
| Session and Rules regression behavior | **Fixed and locally verified** | Current complete suites pass 24/24 and 187/187; do not infer production deployment state. |
| Functions source/build and emitted JavaScript | **Fixed and locally verified** | Standalone build, fresh-output parity, and syntax checks pass in the current worktree. |
| Angular type checking/configuration tests | **Fixed and locally verified** | App/spec type checks and 12 config tests pass. |
| Full Angular application build | **Genuine implementation/verification blocker** | Isolated build received SIGTERM/exit 143 without compiler diagnostics; no OOM evidence. Do not claim a build pass. |
| Google signature/provider verification | **Requires external provider verification** | Production implementation uses `verifyIdToken`; real OAuth client/provider exchange is untested. |
| Password upstream throttling | **Genuine implementation/infrastructure blocker** | Post-verification counter does not throttle upstream checks; trusted ingress is absent. Secret provisioning alone is insufficient. |
| Registration enumeration and malformed-state recovery | **Requires an explicit owner decision** | Registration UX and an auditable recovery authority/path are not approved or implemented. |
| Firebase, App Check, IAM, indexes, Actions approvals, monitoring | **Requires production configuration** | Not accessed or verified; follow the sections above only after authorization. |
| Legacy-session cutover | **Requires an explicit owner decision** | Forced reauthentication and communications must be approved; no legacy-token grace path is safe. |

This runbook is a deployment package, not deployment approval. Current
overall local implementation and production release decisions remain
**NO-GO** in the [consolidated report](./phase-6-consolidated-go-gap-report-2026-12-08.md).
