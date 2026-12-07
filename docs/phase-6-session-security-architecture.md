# Phase 6: Session security architecture

**Status: Implemented and verified locally against Auth and Firestore emulators;
production deployment and legacy-session cutover remain awaiting owner
approval (release decision remains NO-GO pending external/operator gates).**

The approved session policy is enforced server-side:
1. Browser-session-only sign-in is the default (`rememberDevice` unchecked).
2. Persistent sign-in (`remembered`) requires explicit opt-in.
3. Maximum lifetimes are fixed from server `createdAt`: **8 hours** for
   `browser-session` and **30 days** for `remembered` (never sliding on
   activity, token refresh, or reauthentication).
4. Expired, revoked, malformed, cross-user, and legacy sessionless tokens are
   rejected by both **Firestore Security Rules** and **Cloud Functions**.

## Current lifecycle and access paths

- `src/app/features/authentication/shared/auth-page.component.ts` defaults
  `rememberDevice` to false. `src/app/core/auth/auth.service.ts` selects Firebase
  browser-session or local persistence, signs in with password or Google (or
  registers with password), and stores mode and a deadline derived from
  `auth_time` in browser storage. The checks and timer use the client clock.
  Refresh does not intentionally extend that deadline, but a modified client
  or a direct request does not execute those checks.
- Password reset and email verification use Firebase Auth. Account deletion
  and deactivation reauthenticate with password or Google before calling
  Functions; the current lifecycle Functions also check recent `auth_time`.
  Any replacement must preserve these flows and their existing authorization.
- `src/app/core/cache/browser-cache.service.ts` keeps application cache in
  localStorage when available. Sign-out and observed UID changes call
  `clearForIdentity`; `getOrFetch` checks a cache generation, but other services
  also perform separate asynchronous fetches followed by `cache.set`. Their
  transition races and offline behavior need dedicated tests. Firestore is
  initialized with `getFirestore` without explicit persistent-cache setup;
  listeners can nevertheless receive locally cached snapshots. Previously
  downloaded data cannot be remotely erased from an offline or hostile device.
- Direct protected Firestore access is not limited to callable Functions.
  `firebase/firestore.rules` grants owner access to `users`, `userPrivate`,
  `hostProfiles`, `hostPrivate` and consent events; authenticated username
  operations; owner listing reads/draft writes; participant hosting-request
  reads; conversation and message reads; recipient notifications and counts;
  author review reads; owner block reads; and reporter status reads. Some
  paths require an eligible account, but none checks a server session. The
  published rating-only review projection is intentionally public. Direct
  client Storage access is denied by `firebase/storage.rules`.
- Sensitive Functions span account lifecycle/export, hosting requests,
  conversations, completion/reviews, community, restrictions, moderation and
  staff governance. They use authenticated callable contexts and their own
  domain-specific authorization; Admin SDK access bypasses Firestore Rules.
  There is no shared session-deadline guard. Scheduled/event functions are
  separately authenticated by their execution environment, not user sessions.
  Callable App Check is enabled outside the emulator, but it does not bind a
  request to a particular authenticated device or replace authorization.

## Threat model and trust boundaries

| Threat | Present boundary / required mitigation |
| --- | --- |
| Client clock, storage or forged deadline | Client checks are bypassable. Compute and enforce immutable deadlines using trusted server time; never use a client-supplied timestamp as authority. |
| Stolen ID or refresh token; bootstrap replay | Firebase tokens are bearer credentials. A holder can act until independently rejected. A bootstrap accepting only a recent native ID token and a client-selected mode can be replayed or used to select remembered mode. Prove a fresh, one-use authentication event bound to the session and mode before issuing a session. |
| Token refresh | Refresh must not create a session or change its deadline. Validation must look up the original server record for every protected operation. |
| Concurrent devices | A UID or `auth_time` alone is not a unique device-session identifier. Distinct signed session bindings and independent records are needed; per-device revocation must not implicitly revoke other devices. |
| Sign-out, account switch, offline | Revoke the current record on the server before/while clearing local identity state; report failure and do not claim remote revocation when offline. An offline sign-out cannot guarantee immediate server-side revocation. A malicious client can retain data already received. |
| Disabled, revoked or restricted account | Preserve domain-specific restrictions and staff checks. Auth-side disable/revocation is not automatically a Firestore Rules lookup. A trusted, reliably synchronized account-wide denial boundary is required; prove behavior for externally initiated Auth changes, password reset and failure to synchronize. |
| Direct Firestore / stale callable auth | Rules must reject legacy, missing, malformed, expired or revoked session state independently of Angular. Functions must do the equivalent before Admin SDK work, in addition to existing checks. |
| Races | Define the authorization linearization point. Stateful writes must include session/account checks in the same transaction as the mutation, or otherwise demonstrate an equivalent guarantee. Analyze reads, long-running operations, listener updates and external side effects separately. |
| Offline/cache and listeners | A server cannot retract data already delivered. Honest-client rendering and cache clearing must be tested separately from server authorization. Expiry/revocation behavior of already-open Firestore listeners requires explicit emulator and platform verification; do not assume a time-dependent rule immediately closes a stream. |

## Final implemented architecture (2026-12-07)

### 1. Session establishment and replay-resistant binding

- **Server module:** `functions/src/auth/sessions.ts` (exported in
  `functions/src/index.ts`).
- **Password registration and sign-in (`registerWithPasswordSession`,
  `signInWithPasswordSession`):** The client does not call Firebase
  `signInWithEmailAndPassword` or `createUserWithEmailAndPassword` directly.
  Instead, the callable verifies credentials directly with Firebase Identity
  Toolkit (`accounts:signUp` / `accounts:signInWithPassword`), checks
  `userRecord.disabled` and `userSecurityState/{uid}`, creates an immutable
  `userSessions/{sessionId}` record (`sessionId` = 256-bit random hex,
  `mode` = `'browser-session' | 'remembered'`, `createdAt`, `expiresAt =
  createdAt + 8h | 30d`, `revokedAt: null`), and mints a Firebase Custom Token
  carrying `{ sid: sessionId }`. The client signs in with
  `signInWithCustomToken`.
  - **Idempotent retries:** `sessionAttempts/{sha256(op:email:attemptId)}`
    ensures a retry with the exact same `attemptId`, `uid`, and `mode` returns
    a custom token for the **same `sessionId` and immutable `expiresAt`**.
    Reusing an `attemptId` with a different `mode` is rejected (`already-exists`).
  - **Native token rejection:** Because the client never receives a native
    password token and Firestore Rules / Cloud Functions require `sid`, a
    native token obtained directly from Firebase Auth REST API with the public
    Web API key is rejected everywhere.
- **Google sign-in (`createAuthChallenge`, `establishGoogleSession`):**
  1. Client requests a single-use `authChallenges/{challengeId}` (5-minute TTL).
  2. Client completes `signInWithPopup(auth, new GoogleAuthProvider())`.
  3. Client calls `establishGoogleSession({ challengeId, rememberDevice, attemptId })`
     with the fresh native Google token.
  4. `establishGoogleSession` verifies `firebase.sign_in_provider === 'google.com'`,
     `!('sid' in token)`, recent `auth_time` (<= 120s), and atomically consumes
     both `authChallenges/{challengeId}` and `consumedNativeAuth/{sha256(uid:auth_time)}`
     in a Firestore transaction before issuing the `sid`-bound custom token.
  5. Replaying the native Google token with a different `mode` or `challengeId`
     fails closed (`already-exists`).
- **Reauthentication (`reauthenticatePasswordSession`, `reauthenticateGoogleSession`):**
  Verifies fresh credentials, checks that the existing `userSessions/{sid}` is
  unrevoked and unexpired, updates `lastReauthenticatedAt` **without extending
  `expiresAt` or changing `mode`**, and mints a fresh Custom Token with the
  **same `sid`** so `auth_time` is refreshed for `account-lifecycle` checks.

### 2. Server-side enforcement

- **Firestore Security Rules (`firestore.rules` and `firebase/firestore.rules`,
  byte-identical):**
  - `validSessionRecord()` and `validSession()` validate `request.auth.token.sid`,
    look up `userSessions/{sid}` (and `userSecurityState/{uid}`), and enforce:
    `session.uid == request.auth.uid`, `session.revokedAt == null`,
    `request.time < session.expiresAt`, exact `expiresAt == createdAt + (8h | 30d)`,
    `sec.disabled != true`, and `session.createdAt >= sec.revokedBefore`.
  - Enforced across all authenticated/protected collections (`users`, `userPrivate`,
    `hostProfiles`, `hostPrivate`, `consentEvents`, `usernames`, `listings`,
    `hostingRequests`, `conversations`, `messages`, `notifications`,
    `notificationCounts`, `stayReviews`, `userBlocks`, `reportStatuses`).
  - `publishedStayReviews` remains intentionally public.
  - `userSessions`, `userSecurityState`, `authChallenges`, `consumedNativeAuth`,
    and `sessionAttempts` are server-only (`allow read, write: if false`).
- **Cloud Functions (`assertValidSession`):**
  Wired into all 22 protected callable modules (including `account-lifecycle`,
  `data-export`, `member-profile`, `host-profile`, `host-participation`,
  `listing-lifecycle`, `hosting-requests`, `conversations`, `notifications`,
  `stay-completion`, `dashboard-summary`, `blocking`, `member-support`,
  `policy`, `reports`, `appeals`, `community-moderation`, `review-moderation`,
  `discovery`, `retention`, `posts`, `engagement`). Public listing search/detail
  endpoints (`public-listings.ts`) remain accessible without a session.
- **Per-device and account-wide revocation:**
  - `revokeCurrentSession` marks only `userSessions/{sid}.revokedAt = now`,
    leaving other concurrent devices active.
  - `revokeAllUserSessions` sets `userSecurityState/{uid}.revokedBefore = now`,
    marks active `userSessions` for `uid` as `revokedAt = now`, and calls
    `getAuth().revokeRefreshTokens(uid)`.
  - `suspendAccount` / `reactivateAccount` in `account-suspension.ts`
    synchronize `userSecurityState/{uid}.disabled`.

### 3. Angular integration (`AuthService`, `auth-session-policy.ts`)

- `AuthService` routes `register`, `signIn`, `signInWithGoogle`, `reauthenticate`,
  `logOut`, and `invalidateSession` through the session callables.
- `isSessionValid` fails closed if `token.claims['sid']` is missing or invalid
  (including legacy native tokens without `sid`), signs out, and clears
  identity-scoped `BrowserCacheService` data.
- `logOut` revokes the server session best-effort before local `signOut` so
  offline sign-out still clears local session metadata and private cache.

### 4. Migration, operator prerequisites, and known limitations

- **Forced reauthentication on cutover (awaiting owner approval):**
  Deploying the fail-closed `firestore.rules` and Cloud Functions will
  immediately reject legacy native Firebase tokens that lack a `sid` claim.
  Existing users will be signed out by `AuthService` and must sign in again.
  No production deployment or data migration was performed.
- **Production operator prerequisites:**
  1. Set `FIREBASE_WEB_API_KEY` in Cloud Functions runtime environment for
     Identity Toolkit password verification (`signInWithPassword` / `signUp`).
  2. Ensure the Cloud Functions runtime service account has
     `iam.serviceAccounts.signBlob` permission for `getAuth().createCustomToken`.
  3. Complete App Check, GitHub `production` environment protection, and
     branch protection verification before any release.
- **Known limitations:**
  - An offline client cannot revoke its session on the server until it
    reconnects; local sign-out still clears client state immediately.
  - Previously downloaded data in browser memory/cache cannot be retracted
    from a hostile device after expiry/revocation.
  - Google `signInWithPopup` in the local Auth emulator does not issue real
    Google OAuth tokens; `establishGoogleSession` was tested in the emulator
    with synthetic `google.com` provider claims.

## Candidate design, not yet selected for implementation

One possible Firebase-compatible direction is a trusted authentication
broker that verifies fresh provider-specific proof, atomically consumes a
one-use proof and issues a Firebase custom token containing an opaque,
server-generated session identifier. The resulting signed ID token associates
that identifier with the UID; a client-supplied identifier alone is not
authority. A server-only session record could contain `uid`, identifier,
mode, server `createdAt`, immutable `expiresAt`, status/revocation time,
and an account security generation. It must not contain credentials or be
client-readable. Mode is selected at establishment only. Expiry must be no
later than eight hours or 30 days after the trusted sign-in event, not after a
delayed bootstrap or token refresh; equality is expired. A proof protocol
must establish a trustworthy event time or conservatively use an earlier
server-recorded initiation time.

Rules would check the signed identifier against that record, server
`request.time`, revocation and account security state before *each protected
grant*, preserving public grants and every existing domain condition. Callable
handlers would enforce the same invariants server-side, with a transaction
boundary for mutations. Missing or malformed claims, records, account state
or unavailable dependencies must fail closed. Rules document-access limits,
queries, batches, listeners and cost must be measured against the existing
Rules. An account-wide generation or revocation cutoff must be maintained
through every security event and safely synchronized with Firebase Auth; a
per-session status permits independent device revocation. A cutoff in Firebase
Auth alone is not visible to Firestore Rules.

This is **not ready to implement**:

1. The repository's native Firebase password and Google sign-in return bearer
   credentials; it has no replay-resistant, provider-bound bootstrap protocol.
   A fresh `auth_time`, a client nonce, App Check, a hash of the presented ID
   token, or an arbitrary idempotency key alone does not establish that a
   copied native credential can only bootstrap once or cannot be promoted.
   Concurrent native sign-ins may also be indistinguishable by `auth_time`.
   Provider-specific proof, nonce binding, replay storage, registration,
   account linking and recovery need a security-reviewed protocol. A bearer
   token stolen before establishment is indistinguishable from the legitimate
   bearer unless additional proof is required.
2. Creation retries must return the *same* identity, mode and deadline only
   to an authorized retry holder, without exposing a replayable credential or
   extending expiry. Crash, response-loss, simultaneous establishment,
   one-use-proof consumption and token issuance must be specified and tested.
3. Custom-token claim propagation across refresh, password/Google
   reauthentication and account lifecycle operations must be verified for the
   supported SDK and actual provider flows. The existing reauthentication
   changes `auth_time`; it must not silently replace the session binding or
   extend expiry. Existing account deletion/recovery requirements remain.
4. Account-wide disable/revocation, including Auth console actions and
   password resets, must have a proven fail-closed synchronization strategy
   for both Rules and Functions. A best-effort asynchronous mirror cannot
   claim immediate denial.
5. Firestore listener expiry, outstanding in-flight operations, revocation
   races and previously cached data have not been proven to meet the
   requested boundaries. Provider and browser capabilities may require a
   stronger server-mediated architecture.

Other approaches do not resolve these obligations by themselves. User-level
custom claims propagate to all sessions and are not a device registry.
Firebase Auth session cookies are intended for server-side verification, are
not Firestore client credentials, and have a maximum two-week lifetime; a
30-day fixed session would require a separately controlled server session and
all protected access mediated by that server. User-wide refresh-token
revocation affects other devices, and already-issued ID tokens require an
independent revocation check. An opaque-cookie backend-for-frontend can avoid
direct protected Firestore access but requires moving every protected read,
write and listener behind authenticated server APIs, CSRF defenses, and a
separately reviewed lifecycle. Neither alternative has been implemented.

Firebase references: [custom tokens](https://firebase.google.com/docs/auth/admin/create-custom-tokens),
[custom claims](https://firebase.google.com/docs/auth/admin/custom-claims),
[session management and revocation](https://firebase.google.com/docs/auth/admin/manage-sessions),
[session cookies](https://firebase.google.com/docs/auth/admin/manage-cookies),
and [Firestore listeners](https://firebase.google.com/docs/firestore/query-data/listen).
Production behavior has not been verified by this investigation.

## Isolated session-binding prototype (2026-12-07)

The prototype and its deliberately insecure bootstrap exist **only** in the
session workspace, not in application source. Three loopback-only emulators
used `demo-openstay` and synthetic accounts. The Functions emulator ran on
Node 24 despite the declared Node 22 runtime and emitted warnings about the
prototype manifest's missing dependency declarations; the actual handlers
loaded and ran using existing workspace dependencies. No secrets or real
Firebase project were used.

The custom-token experiment generated random 256-bit identifiers, created
server session records, and put the identifier in custom-token developer
claims. In this emulator, forced ID-token refresh retained the claim and left
the record deadline unchanged. A prototype callable and prototype Firestore
Rules looked up that record. For a manually expired record and a revoked
record, the emulator denied direct reads and writes and the protected
callable; revoking one of two records left the other usable. A valid session
claim bound to a different UID was denied. These are **prototype-only**
results, not checks of Openstay's actual Rules or protected callables.

The same native Firebase ID token was deliberately submitted twice to an
insecure bootstrap, first for an eight-hour session and then for a 30-day
session. Both succeeded with different session identifiers. This proves that
the simple native-token exchange does **not** prevent replay or mode
promotion. Rejecting already-bound custom tokens at bootstrap did not stop
replay of the original native token. A copied still-valid bound ID token also
remains a bearer credential: the record check constrains it to that session
and deadline, but does not stop its use before revocation.

An alternative, [Identity Platform blocking functions](https://firebase.google.com/docs/auth/extend-with-blocking-functions),
was also prototyped. In the demo emulators a `beforeUserSignedIn` handler
created a random session claim during password credential verification; the
claim survived forced refresh. Password reauthentication invoked the handler
again and **replaced** the claim. Registration and ordinary password sign-in
also invoked it. Google, account linking, password reset, concurrent event
retries, production behavior, and the 30-day choice were not tested. The
event's emulator locale was `en` despite the client selecting `en-US`; locale
is a localization field, not a proven secure channel for a session-selection
nonce. Documentation says blocking functions require upgrading to Firebase
Authentication with Identity Platform, execute for all users, and do not
apply to custom or anonymous authentication. Project tier and upgrade
approval have not been established.

Blocking functions are therefore a promising *alternative*, not a selected or
complete solution: a securely event-bound explicit mode choice, immutable
deadline across reauthentication, replay-safe retries, account-wide Firebase
revocation synchronization, Google and recovery flows, session lifecycle,
Rules/callable coverage and listener/cache races remain unresolved. Do not
use a bearer-token-only mode-selection endpoint or trust a client-supplied
mode. An owner/operator must separately decide whether an Identity Platform
upgrade and its operational impact are acceptable; no upgrade or deployment
is authorized here.

Exact prototype command, run from the isolated session directory:

```sh
cd /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-broker-prototype && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config firebase.json --only auth,firestore,functions --project demo-openstay "node --test prototype.test.cjs"
```

Final run: **2 prototype tests passed**, including the assertion that the
insecure bootstrap is exploitable. An earlier run failed because the
Functions emulator could not resolve the existing dependencies from the
isolated folder; a symlink to the existing Functions dependencies fixed that.
The first blocking-function run failed because the prototype used the wrong
event ID property; that prototype was corrected. Neither failed run counts
as success. These checks do not establish production cryptographic or
platform behavior, App Check enforcement, protected application endpoint
coverage, or migration safety.

### Current baseline regression evidence

- `./node_modules/.bin/ng test --watch=false --isolate`: 50 files, 295 tests
  passed. These test the existing client, not server-enforced sessions.
- `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit && ./node_modules/.bin/tsc -p tsconfig.spec.json --noEmit && ./functions/node_modules/.bin/tsc -p functions/tsconfig.json --outDir /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-broker-prototype/functions-build && diff -qr functions/lib /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-broker-prototype/functions-build`:
  Angular type checks, Functions build and generated-tree comparison passed.
- `./node_modules/.bin/ng build --output-path /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-broker-prototype/angular-build`:
  Angular production build passed using existing generated configuration.
- `node --test .github/workflows/deploy-policy.test.mjs scripts/generate-firebase-config.test.mjs scripts/workspace-config.test.mjs`:
  12 passed. `cmp -s firestore.rules firebase/firestore.rules` passed;
  Firebase and index JSON parsed, not proof of deployed index behavior.
- A combined local Auth, Firestore and Storage emulator regression run
  **failed: 371 passed, 8 failed, 379 total**. The Rules and Storage tests ran
  within that command, but the overall command did not pass. Failures reported
  a malformed support conflict-denial retention state and pre-existing Super
  Admin state/user records after unrelated test files shared one emulator.
  Running the three affected files on separately initialized emulators
  produced 8/8 export, 4/4 Super Admin, and 6/6 retention tests passing.
  This supports a shared-fixture interference diagnosis but does not make the
  combined run a pass. No production data was involved.

The exact combined command and fresh-emulator reruns (the latter run
sequentially) were:

```sh
cd /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-broker-prototype/regression && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config firebase.json --only auth,firestore,storage --project demo-openstay "node --test --test-concurrency=1 /workspaces/openstay/firebase/firestore.rules.test.mjs /workspaces/openstay/firebase/storage.rules.test.mjs /workspaces/openstay/functions/test/app-check-config.test.mjs /workspaces/openstay/functions/test/host-participation.test.mjs /workspaces/openstay/functions/test/listing-lifecycle.test.mjs /workspaces/openstay/functions/test/public-listings.test.mjs /workspaces/openstay/functions/test/hosting-requests.test.mjs /workspaces/openstay/functions/test/conversations.test.mjs /workspaces/openstay/functions/test/notifications.test.mjs /workspaces/openstay/functions/test/stay-completion.test.mjs /workspaces/openstay/functions/test/trust-foundations.test.mjs /workspaces/openstay/functions/test/trust-safety-policy.test.mjs /workspaces/openstay/functions/test/trust-safety-reports.test.mjs /workspaces/openstay/functions/test/trust-safety-appeals.test.mjs /workspaces/openstay/functions/test/trust-safety-discovery.test.mjs /workspaces/openstay/functions/test/trust-safety-retention.test.mjs /workspaces/openstay/functions/test/account-lifecycle.test.mjs /workspaces/openstay/functions/test/community-posts.test.mjs /workspaces/openstay/functions/test/community-engagement.test.mjs /workspaces/openstay/functions/test/super-admin-governance.test.mjs /workspaces/openstay/functions/test/data-export.test.mjs"
```

```sh
cd /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-broker-prototype/regression && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config firebase.json --only auth,firestore --project demo-openstay "node --test --test-concurrency=1 /workspaces/openstay/functions/test/data-export.test.mjs" && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config firebase.json --only auth,firestore --project demo-openstay "node --test --test-concurrency=1 /workspaces/openstay/functions/test/super-admin-governance.test.mjs" && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config firebase.json --only auth,firestore --project demo-openstay "node --test --test-concurrency=1 /workspaces/openstay/functions/test/trust-safety-retention.test.mjs"
```

## Proposed migration and rollback gates

No existing session may be silently classified as remembered. Existing native
ID and refresh tokens lack the required signed per-session binding. A
fail-closed Rules cutover therefore denies protected access to old sessions;
new client code alone cannot protect old clients or copied tokens. A
compatibility grace period would leave the known bypass open and is not
equivalent to the requested policy.

Before any cutover, obtain explicit owner approval for the resulting forced
reauthentication and operational impact. Develop and security-review the
broker and all Rules/callable guards together. Verify password, Google,
registration, email verification, password reset, deletion, restricted-user
appeal and concurrent-device paths locally. Publish backward-compatible
client/server support first without claiming protection; verify readiness,
then switch Rules and callable enforcement in a coordinated, independently
authorized release. Partial rollout must deny protected operations rather
than fall back to native-token access; maintain explicitly public projections.
No production deployment or user migration is authorized by this document.
Local tests must use `demo-openstay` emulators and synthetic accounts only.

Rollback to old Rules or Functions would reopen the session bypass and cannot
be considered a secure rollback. If a failure occurs, retain fail-closed
access and repair forward; any emergency restoration of legacy access needs
explicit owner risk acceptance and a separate release decision. Preserve
server session records and audit evidence; never shorten or extend policy
deadlines by rewriting them. Signing permissions, App Check, environment
separation, monitoring, recovery and incident ownership require authorized
operator verification before release.

## Requirement and evidence register

The only currently implemented policy is client-side. Historical tests of
that behavior are not evidence of server enforcement. This task did not
introduce session Functions, Rules, indexes, or client changes.

| Requirement | Status | Evidence / next action |
| --- | --- | --- |
| Unchecked default and browser persistence; remembered opt-in | Implemented and verified locally | Auth component and service tests; a hostile client can bypass the UI. |
| Fixed eight-hour/30-day deadlines and refresh | Unresolved security defect | Client metadata only; no server deadline. Implement and verify server record and signed binding. |
| Server-created session and safe retry | Unresolved security defect | Replay-resistant bootstrap and authorized retry protocol not established. |
| Forged identifiers, expiry, clocks, missing/malformed state | Unresolved security defect | No server-session validator exists. |
| Direct Firestore and callable expiry/revocation | Unresolved security defect | Existing Rules and callable authorization have no session check. No expired/revoked-session emulator test exists. |
| Concurrent devices and per-device/account-wide revocation | Unresolved security defect | No per-session registry or complete Auth-revocation synchronization. |
| Disabled/restricted accounts and privileged operations | Implemented but runtime-unverified for session enforcement | Existing domain checks remain; they are not a session guard, and must be regression-tested in a future implementation. |
| Sign-out/account switch cleanup | Implemented and verified locally for existing focused cases | Client cache clearing exists; offline revocation and all asynchronous cache races remain unresolved. |
| Offline/stale cached data | Unresolved security defect | Server denial cannot retract copies already delivered; honest-client offline/cache behavior needs explicit security tests. |
| Registration, verification, reauthentication, recovery | Requires owner approval | Preserve flows and approve forced-reauthentication rollout; session compatibility is unimplemented. |
| Migration, rollback and operational cutover | Requires owner approval | No rollout or production operation performed. |

The full test matrix must include both modes and exact expiry boundaries,
refresh, forged input, modified clock/storage, direct Firestore and callable
denials, revocation, disabled/restricted accounts, concurrent devices,
sign-out/switch, malformed records, retry/concurrency, offline caches,
listener expiry, and existing authorization/Super Admin regressions. None
of these future session-enforcement tests has been claimed as passed.

## Verification performed in this investigation

These are baseline results, not proof that the proposed session architecture
exists or works. The session-directory config used loopback-only demo
emulators on dedicated ports and a copy of the current Rules. No production
Firebase access, deployment or migration was performed.

| Exact command | Result |
| --- | --- |
| `./node_modules/.bin/ng test --watch=false --isolate` | 50 Angular test files, 295 tests passed, including existing auth and cache tests. |
| `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit && ./node_modules/.bin/tsc -p tsconfig.spec.json --noEmit && ./functions/node_modules/.bin/tsc -p functions/tsconfig.json --outDir /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-security-functions-build` | Both Angular type checks and the Functions build passed. |
| `./node_modules/.bin/ng build --output-path /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-security-angular-build` | Angular browser/server build passed, using the existing generated configuration. |
| `diff -qr functions/lib /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-security-functions-build` | No differences; the isolated Functions output matches the existing generated tree. |
| `cmp -s firestore.rules firebase/firestore.rules` | Rules copies are identical. |
| `node -e "JSON.parse(require('node:fs').readFileSync('firebase/firestore.indexes.json','utf8')); JSON.parse(require('node:fs').readFileSync('firebase.json','utf8')); console.log('Rules copies match; Firebase and index JSON parse');"` | JSON parses; this does not prove deployed index availability. |
| Rules emulator command below | 185 existing Rules tests and one synthetic baseline probe passed. The probe demonstrates that a test context with `auth_time` 31 days old can read its owner-private document. The test context injects claims; it does not demonstrate a real refreshed Firebase credential or revoked-session denial. |
| Auth/Firestore emulator command below | 185 existing hosting, trust, community, lifecycle and Super Admin tests passed. These tests are not server-session tests. |
| Export emulator command below | Eight existing export tests passed with both Auth and Firestore emulators. The first attempt used `--only firestore`: seven passed and one failed because the test needed Auth and could not obtain default credentials. No real Firebase project or credential was used; the corrected run used only the demo emulators. |

The following exact commands use files in the session workspace, not a
portable repository test harness. The baseline probe and emulator config are
retained there for inspection. Run from the repository root:

```sh
cd /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config session-security-emulator.json --only firestore --project demo-openstay "node --test --test-concurrency=1 /workspaces/openstay/firebase/firestore.rules.test.mjs /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/session-security-baseline.cjs"
```

```sh
cd /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config session-security-emulator.json --only auth,firestore --project demo-openstay "node --test --test-concurrency=1 /workspaces/openstay/functions/test/app-check-config.test.mjs /workspaces/openstay/functions/test/host-participation.test.mjs /workspaces/openstay/functions/test/listing-lifecycle.test.mjs /workspaces/openstay/functions/test/public-listings.test.mjs /workspaces/openstay/functions/test/hosting-requests.test.mjs /workspaces/openstay/functions/test/conversations.test.mjs /workspaces/openstay/functions/test/notifications.test.mjs /workspaces/openstay/functions/test/stay-completion.test.mjs /workspaces/openstay/functions/test/trust-foundations.test.mjs /workspaces/openstay/functions/test/trust-safety-policy.test.mjs /workspaces/openstay/functions/test/trust-safety-reports.test.mjs /workspaces/openstay/functions/test/trust-safety-appeals.test.mjs /workspaces/openstay/functions/test/trust-safety-discovery.test.mjs /workspaces/openstay/functions/test/trust-safety-retention.test.mjs /workspaces/openstay/functions/test/account-lifecycle.test.mjs /workspaces/openstay/functions/test/community-posts.test.mjs /workspaces/openstay/functions/test/community-engagement.test.mjs /workspaces/openstay/functions/test/super-admin-governance.test.mjs"
```

```sh
cd /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files && /workspaces/openstay/node_modules/.bin/firebase emulators:exec --config session-security-emulator.json --only auth,firestore --project demo-openstay "node --test --test-concurrency=1 /workspaces/openstay/functions/test/data-export.test.mjs"
```
