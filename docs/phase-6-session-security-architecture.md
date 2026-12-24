# Phase 6: Session security architecture

## Final verification and current blockers — 2026-12-08

**Decision: NO-GO — Phase 6 implementation and release blockers remain.**
The complete local hosting, session, Rules and callable-boundary suites pass
185/185, 24/24, 187/187 and 282/282, respectively. Angular app/spec
type-checking and seven authentication/session/cache spec files also pass
(57/57). Separate data-export and support regressions pass 8/8, 36/36, 3/3
and 2/2 under isolated test processes/emulators. The Functions build and
generated-output parity pass. Full Angular
application builds repeatedly receive SIGTERM (exit 143); cgroup OOM counters
remain zero, but the external signal source is unknown, so no full Angular
build pass is claimed.

The latest complete session rerun passed 24/24. The first complete Rules run
cancelled nine tests after a nested listing-consent operation remained pending;
it had 75 passes and no assertion failures. The isolated listing test passed
17/17 and a fresh complete Rules rerun passed 187/187. No expression-budget
warning, emulator port conflict, or OOM was observed. The transient SDK promise
cause remains unidentified and the cancelled run is not counted as a pass.
Angular app/spec typechecking passed; an isolated full Angular build again
exited 143 without a compiler diagnostic.

The current password abuse control uses a trusted-ingress HMAC source
identifier, a 20-failure rolling 15-minute window and a 15-minute cooldown.
It does not persist raw IP addresses or key lockout by email/UID, and
successful authentication bypasses the failure budget. However, the Firebase
password verification call occurs before recording the failed attempt, so the
cooldown does not prevent upstream password checks during the cooldown window.
The ingress attestation and HMAC secret are not provisioned or verified in a
deployed environment. The approved effective source-throttle requirement is
therefore **OPEN**.

Google ID-token verification uses `google-auth-library.verifyIdToken` and
checks issuer, audience, expiry/issue time, nonce, challenge and identity
binding. The 24-test session suite uses an injected verifier for its claim and
replay cases; live Google/OAuth configuration remains unverified. Challenge
admission is capped at 100 per five-minute bucket, and cleanup conditionally
deletes at most 200 expired records per collection while observing backlog.
Production convergence under sustained creation is not established.

The unresolved implementation/owner items are registration email
enumeration, an authorized and auditable recovery path for malformed security
state, trusted ingress and secret provisioning, and live provider/App Check
configuration. The consolidated
[Phase 6 report](./phase-6-consolidated-go-gap-report-2026-12-08.md) contains
the current phase matrix, endpoint inventory, finding register, test commands,
and production limitations. M5.20's historical NO-GO is unchanged.

## Historical verification snapshot — superseded

The following status was recorded before the final clean reruns. Its old test
counts and challenge-admission statements are not current evidence.

**Final verification recovery:** Complete local session and Rules suites
passed 20/20 and 187/187, respectively, and the callable boundary test passed
282/282. A no-worker Node test run with bounded Java/Node heaps completed;
earlier termination-signal causes remain unknown. Runtime boundary tests cover
anonymous calls for all 94 non-public exports and missing/revoked sessions for
92; Google reauthentication uses separate transactional session validation,
and single-session revocation deliberately permits idempotent retries. Staff
and listing fixtures were corrected and their complete files passed 7/7 and
22/22. The
[consolidated report](./phase-6-consolidated-go-gap-report-2026-12-08.md)
contains the current endpoint matrix, limitations and commands. The decision
remains **NO-GO** because the credential throttle, registration enumeration,
challenge admission/capacity and authorized recovery remain open.

**Remediation is incomplete; production release remains NO-GO.** M5.20's
historical NO-GO status is unchanged. The
[consolidated verification and gap report](./phase-6-consolidated-go-gap-report-2026-12-08.md)
records the current review, including the unresolved source-cooldown policy
conflict and the locally implemented cutoff consistency check across session
validation, issuance, Google reauthentication, and Rules. Session-record
cleanup uses bounded five-minute batches with conditional deletes, but
challenge admission remains unbounded. The complete final session suite passed
20/20, and the complete post-refactor Rules suite passed 187/187. Earlier
attempts were interrupted. The entries below this status section record
earlier investigation snapshots; where they conflict with the consolidated
report, that report describes the current worktree.

### Earlier local follow-up — 2026-12-08

Google ID-token processing now explicitly validates issuer, configured
audience, expiry, issue time, and challenge nonce after signature verification.
Synthetic injected-verifier tests pass; live Google provider behavior remains
unverified. Cleanup now orders eligible timestamp records oldest-first,
conditionally deletes at most 200 per collection, observes a 201-record page
for backlog indication, skips malformed expiry types, and emits structured
counts, age, backlog, and sanitized failure logs. This still does not bound
challenge creation or prove backlog convergence.

Listing Rules use staged conditional validation without removing authorization
or schema checks. The focused post-refactor Rules selection passed 116/116
with no expression-budget warnings; an isolated listing test passed 17/17.
The full final session suite passed 20/20. The full Rules suite was attempted
twice after the refactor but its test worker terminated mid-listing group
(68/69 and 70/71 test-runner counts, each with a failed test-file worker and no
underlying assertion report). The cause remains unestablished; the direct
retry lost its emulator and timed out, so it is not counted. Phase 6 remains
NO-GO.

C3 source inventory found 100 callable exports, with all source names present
in the generated runtime. Ninety protected business callables across 22
modules and two protected auth/session callables use `assertValidSession`.
Google reauthentication performs its own transactional state validation;
single-session revocation permits owner-bound idempotent retries. Four auth
bootstrap and two public listing callables are the explicit public exceptions.
The later runtime boundary test is described in the current status above.
A fresh isolated TypeScript build matched `functions/lib` recursively,
including the registered five-minute session cleanup schedule.

### Implemented changes

- **Google challenge binding:** `createAuthChallenge` now persists the selected
  session mode, attempt-ID hash, and a commitment to a client-generated
  256-bit binding secret with its one-time, five-minute challenge. Angular
  sends only the secret's SHA-256 commitment at challenge creation, passes the
  challenge as the Google OIDC nonce, then forwards the provider ID token,
  attempt ID, and secret at exchange. Functions verifies the ID token against
  the configured `GOOGLE_OAUTH_CLIENT_ID`, matches its nonce and subject to the
  challenge and verified Firebase identity claims, validates the attempt ID and
  secret against their stored commitments, then consumes the exact
  provider-token hash and challenge in one Firestore transaction. Thus the
  provider token alone does not reveal the challenge's attempt ID or secret.
  The created session gets its mode only from the challenge. Exact
  same-attempt retries return the existing session within the existing retry
  window; replay with a different attempt, missing proof, nonce, UID, or mode
  is rejected. Independent Google tokens with identical integer-second
  `auth_time` values use distinct replay keys. `google-auth-library` is a
  direct Functions dependency. Google reauthentication uses the same proof
  flow, with the challenge additionally bound to the authenticated UID,
  existing session ID, and immutable session mode; it preserves that session
  ID and expiry while rejecting exact provider-token replay.
- **Password abuse control (current source; not an effective upstream
  throttle):** The normalized-email counter remains removed. The current
  implementation computes a trusted-ingress HMAC source identifier and
  enforces a 20-failure/15-minute window with a 15-minute cooldown, without
  storing raw IPs or blocking successful authentication. Since the counter is
  updated only after Firebase password verification, it does not prevent
  upstream password checks during cooldown. The trusted-ingress attestation
  and secret have not been provisioned or verified. Registration still
  returns `already-exists` for an existing email; an enumeration-resistant
  registration/recovery flow remains open pending an approved UX and policy.
- **Account-wide revocation:** Both Rules copies require a present security
  state with matching UID, `disabled == false`, a timestamp `revokedBefore`,
  and a session created at or after the cutoff on `validSession()` paths.
  Listing-write and conversation participant paths now additionally check
  canonical security state and require its cutoff to match the server-managed
  `users/{uid}.sessionRevokedBefore` projection. Revoke-all and suspension
  advance both atomically. Missing security state for an existing profile and
  malformed existing state fail closed instead of being reconstructed from
  the projection. Public listing discovery and public review projections
  remain public. Client access to security/session documents remains denied.
- **Revoke-all and suspension:** Both operations use transactions that read
  and update the same account/profile security state. Revoke-all never writes
  `disabled: false`; suspension advances (never regresses) the cutoff and sets
  disabled. The cutoff is committed before the 500-session batches, so failed
  or interrupted batches still deny old sessions immediately. A fresh
  authenticated session is required to retry a partially completed revoke.
  Reactivation requires matching canonical and profile cutoffs and preserves
  that cutoff in both records.
- **Google same-second behavior:** The former `(uid, auth_time)` establishment
  collision is removed for independent provider tokens. Exact provider-token
  replay remains denied, except an identical bounded retry returns its already
  established session. The Angular error mapper preserves the recoverable
  “Try signing in again” guidance. Real Google OAuth nonce propagation and
  signature verification still require a separately authorized provider test.

### Verification evidence

The following table records the preceding remediation run, before the
canonical-state changes in the consolidated report; it is not evidence that
the current worktree passed those commands.

Emulator commands used a clean environment with only Auth and Firestore
emulators, `--project demo-openstay`, and local endpoints `127.0.0.1:9099` and
`127.0.0.1:8080`. A pre-test assertion checked the project and both endpoints.
No production credentials or environment configuration were inherited; no
Storage, Hosting, Functions emulator, production resource, or deployment was
used. The Google verifier was dependency-injected in tests, so these results
do not validate a real Google ID token. The emulators shut down after each run.

| Focused check | Result |
| --- | --- |
| `npm --prefix functions run build` | Passed. |
| `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit && ./node_modules/.bin/tsc -p tsconfig.spec.json --noEmit` | Passed for Angular app and specs. |
| `node --test --test-concurrency=1 --test-reporter=dot functions/test/sessions.test.mjs` under local Auth and Firestore emulators | Passed: 15/15. Coverage includes sign-in and reauthentication challenge binding, nonce mismatch, stolen proof without the attempt secret, cross-UID, altered mode, exact replay, expired challenge, concurrent consumption, independent same-second Google tokens, stable reauthentication session/expiry, lockout resistance, 501-session revoke-all, partial batch failure/retry, and suspension races in both operation orders. |
| `node --test --test-concurrency=1 --test-reporter=dot --test-name-pattern="account-wide cutoff\|listing writes enforce owner\|listing creation validates\|listing updates validate\|Firestore Rules reject missing" firebase/firestore.rules.test.mjs` under local Auth and Firestore emulators | Passed: 117/117 selected cases, including missing/malformed security state, unmarked old-session denial, post-cutoff sessions, and supported listing boundaries. |
| `./node_modules/.bin/ng test --watch=false --isolate --include=app/core/auth/auth-session-policy.spec.ts --include=app/core/auth/auth.service.spec.ts --include=app/core/errors/backend-error-message.spec.ts` | Passed: 3 files, 26 tests. |
| `cmp firestore.rules firebase/firestore.rules` and `git diff --check` | Passed after final code and Rules edits. |

### Remaining decisions and release limits

- No live Google OAuth client was used. The runtime must be configured with the
  correct `GOOGLE_OAUTH_CLIENT_ID`, then real provider nonce/audience/subject
  behavior must be verified before release.
- Firebase Auth production abuse controls, trusted-ingress deployment and
  HMAC-secret provisioning are unverified. The application source has a
  source-HMAC cooldown, but it does not stop upstream password verification;
  that approved requirement remains open. Password sign-in errors are
  indistinguishable for wrong-password and unknown-email cases, while
  registration still exposes `already-exists`. An enumeration-resistant
  registration/recovery flow remains a product/security decision.
- No migration or backfill was run. Existing accounts with missing or malformed
  security state, or profiles with a missing, invalid, or inconsistent cutoff
  mirror where required, fail closed and need an owner-approved reconciliation
  path.
- These local results do not verify deployed Rules, indexes, Functions
  configuration, live OAuth, real Firebase Auth abuse controls, or release
  readiness. M5.20 remains NO-GO; production release is not approved.

## Previous remediation report — 2026-12-07 (historical snapshot; superseded above)

**Partial remediation; release remains NO-GO.** At the start of this work
`main` was at `2d5574f0948a85e3c382505e33141c9dfa695af4`. Reflog showed
the four commits following `a4e0030`; nine tracked files were already modified,
none staged or non-ignored untracked. Those changes were preserved.

- **Revoke-all/suspension:** `functions/src/auth/sessions.ts` now validates the
  caller and advances the security cutoff in one transaction without setting
  `disabled: false`. `functions/src/hosting/account-suspension.ts` reads the
  same security record in its transaction and never moves an existing cutoff
  backwards. A cutoff one millisecond beyond the observed time includes
  sessions created in the same millisecond. Batching selects only sessions
  older than that cutoff, in batches of 500; the required composite index is in
  `firebase/firestore.indexes.json`. This prevents a concurrent suspension from
  being overwritten, but does **not** make batch processing atomic. A failed
  batch leaves records unmarked; a fresh authenticated session can retry.
  Functions and Rules paths that consult the cutoff reject the old records,
  but conversation/message and draft listing paths do not, as described below.
  Auth refresh-token revocation remains account-wide, so its effects on a
  concurrently established new device need further evaluation.
- **Firestore Rules:** Both copies now reject malformed non-null cutoffs for
  paths using `validSession()`; their session lookup is evaluated once.
  Missing security-state documents remain accepted under the existing
  bootstrap behavior. They must not be described as fail-closed. A complete
  fail-closed transition requires initializing security state consistently
  and reviewing existing-session compatibility.
- **Unresolved cutoff coverage:** Applying `validSession()` to all previously
  cheaper paths caused legitimate conversation/message reads to exceed the
  Rules document-access budget. Listing creation/update with maximum valid
  fields also hit the 1,000-expression limit: the broader targeted Rules run
  reported 114/120 passes, with four failing boundary subtests and their two
  parent tests. Those attempted path changes were removed, rather than
  breaking legitimate operations or weakening other checks. Existing
  `validSessionRecord()` paths remain vulnerable until their individual
  records are marked. The new Rules regression explicitly reproduces an
  unmarked session reading a conversation after the account cutoff. A follow-up
  attempt mirrored the cutoff into `users/{uid}` so the existing profile read
  could enforce it without another Rules document lookup. Its targeted demo
  emulator run passed the new cutoff assertion but failed three existing
  maximum-house-rule listing cases because Rules evaluation exceeded the
  1,000-expression limit (114/117 selected cases passed). The mirror changes
  were reverted to preserve supported listing behavior; account-wide cutoff
  enforcement on these paths remains unresolved.
- **Google:** No challenge-binding protocol was introduced. Current Firebase
  native ID tokens do not carry the separate challenge/mode proof, and a
  client-generated nonce alone would not bind it to a Google authentication
  event. A synthetic verified-claims handler test reproduces exchange of an
  unrelated challenge into remembered mode; it is not a real Google OAuth or
  App Check test. A provider-supported proof/broker design and owner approval
  are required. The same UID and integer-second `auth_time` still collide;
  exact retries return the same session, while a different exchange fails.
  Its error now says to retry sign-in and contact support if it continues;
  the code does not promise that merely waiting one second is sufficient.
- **Email rate limit:** An emulator test using real local password identity
  verification reproduced victim-targeted exhaustion, including case and
  whitespace normalization and the shared registration/sign-in bucket.
  Its 20-attempt limit, account-existence response differences and unbounded
  distinct-address writes are unchanged. Removing failed-attempt accounting
  would weaken the existing control, and no caller-bound privacy-preserving
  alternative is approved. The owner must select an abuse-control and
  enumeration policy before a complete mitigation.

Verification used only local Auth and Firestore emulators, no imported data,
with a separate session-local config specifying `127.0.0.1:9099` and
`127.0.0.1:8080`. `env -i` removed inherited credentials and project
environment variables; `--project demo-openstay` was explicit and the test
script checked project and endpoints before executing. The emulators stopped
after each command. No Storage or Hosting emulator was started.

| Command | Result |
| --- | --- |
| `npm --prefix functions run build` | Passed after final Functions edits. |
| `env -i HOME=/home/codespace PATH="$PATH" XDG_CONFIG_HOME=/home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-cli CLOUDSDK_CORE_DISABLE_PROMPTS=1 FIREBASE_CLI_DISABLE_UPDATE_CHECK=1 ./node_modules/.bin/firebase emulators:exec --config /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/remediation-emulator.json --project demo-openstay --only auth,firestore 'node -e "if (process.env.GCLOUD_PROJECT !== \"demo-openstay\" || process.env.FIRESTORE_EMULATOR_HOST !== \"127.0.0.1:8080\" || process.env.FIREBASE_AUTH_EMULATOR_HOST !== \"127.0.0.1:9099\") process.exit(1)" && node --test --test-concurrency=1 functions/test/sessions.test.mjs'` | Passed: 11 tests. Synthetic Google handler claims do not verify real provider token binding. |
| Same emulator wrapper, with `node --test --test-concurrency=1 --test-name-pattern="stay review records\|conversation and notification\|conversation reads can fall back\|known limitation: unmarked sessions\|listing writes enforce owner\|listing creation validates\|listing updates validate\|Firestore Rules reject missing" firebase/firestore.rules.test.mjs` as the test command | Passed: 120 tests, including nested cases. This includes a test that deliberately demonstrates the unresolved cutoff bypass; passing does not mean the vulnerability is fixed. |
| Same emulator wrapper, with `node --test --test-concurrency=1 --test-name-pattern="account-wide cutoff\|listing writes enforce owner\|listing creation validates\|listing updates validate\|Firestore Rules reject missing" firebase/firestore.rules.test.mjs` as the test command after reverting the profile mirror | Passed: 117 selected cases, including maximum listing-boundary checks. The unmarked-session cutoff bypass remains demonstrated. |
| `./node_modules/.bin/ng test --watch=false --isolate --include=app/core/auth/auth-session-policy.spec.ts --include=app/core/auth/auth.service.spec.ts --include=app/features/authentication/shared/auth-page.component.spec.ts --include=app/features/authentication/shared/auth-page.login.spec.ts` | Passed: 4 files, 38 tests. |
| `cmp firestore.rules firebase/firestore.rules`, JSON parse of `firebase/firestore.indexes.json`, `git diff --check` | Passed after implementation and documentation updates. |

Focused emulator tests exercised transaction conflicts, a failure injected
after the first 500-session batch, authenticated retry, reactivation in an
existing test, Rules reads/writes, local password authentication and synthetic
Google handler claims. One concurrent schedule is not a proof of all possible
interleavings; externally initiated Firebase Auth state changes, real Google,
production indexes, and deployed behavior were not tested.

## Previous integrity review — historical baseline; superseded by current status

The implementation and verification claims below are historical and are not,
by themselves, evidence of current runtime or production behavior. The final
security review is not complete; in particular, its previous race-safety and
coverage claims must not be used as release approval. M5.20 remains NO-GO.

The inspected branch is `main` at
`2d5574f0948a85e3c382505e33141c9dfa695af4`. Reflog and ancestry show that
`a4e00300f223faa7ea3e0485db00ceb9a140c643` was followed by four commits,
ending at the current HEAD; the earlier report describes the earlier state.
The review began with nine modified tracked files and no non-ignored untracked
files or staged changes. The two Rules copies matched. `functions/lib/index.js`
is tracked and generated; a build to an isolated directory matched all 25
tracked JavaScript outputs. The generated `functions/lib/auth/sessions.js`
is ignored, exists locally, and matched that build. The reported session
source, tests, Angular integration, and architecture document exist.

The security review found that conversation/message reads and draft listing
writes use `validSessionRecord()` without the account-wide `revokedBefore`
check. `revokeAllUserSessions` writes the cutoff before updating individual
sessions in batches; until a record is updated, or if batch processing fails,
these paths can remain available. This is a demonstrated source-level
revocation gap, not proof of a tested runtime exploit. The earlier claim that
all protected Rules enforce the account cutoff is incorrect. A safe correction
must preserve Rules expression/document-access limits and needs focused
Firestore-emulator regression tests; no Rules changes or emulator operations
were made in this review.

Additional source-level findings, not emulator or production reproductions:

- **High — Google bootstrap bearer-token promotion.** A caller with a recent,
  unused native Google Firebase ID token and a valid App Check invocation can
  obtain an unrelated challenge and exchange first with `rememberDevice: true`.
  The resulting session can last 30 days, and the legitimate competing
  exchange loses. The challenge is one-use but is not bound to the browser or
  authentication event. A stolen bearer token is already a credential; this
  defect permits extending it into a remembered session, contrary to the
  approved replay/mode boundary. A replacement binding protocol requires
  design approval and focused runtime verification.
- **Medium — targeted password lockout and write amplification.** Both
  password entry points count every attempt against the same normalized email
  before credential validation. Twenty failed attempts from a caller able to
  invoke the App Check-protected callable block a victim's password sign-in
  and registration until the 15-minute window resets. The counter transaction
  is atomic. Case/whitespace normalize; provider-specific aliases do not,
  and their identity behavior is unverified. Distinct addresses can create
  distinct documents without a global bound; daily cleanup removes at most
  200 eligible records per collection, so a backlog can grow. Registration's
  existing-email error also differs from the sign-in credential error.
  Avoiding victim-targeted lockout while maintaining abuse controls requires
  an approved mitigation; no IP/device tracking or external service was added.
- **Medium — revoke-all/suspension state race.** The nontransactional
  revoke-all write can overwrite a concurrently committed `disabled: true`
  with `false` and replace the cutoff with an older timestamp. The subsequent
  per-session batch normally revokes sessions, and session creation also
  checks account state. A partial batch failure combined with stale state is
  an unverified residual access risk, not a proven complete suspension bypass.
  Fixing the state race safely requires concurrency and failure tests.
- **Low — Google same-second collisions.** Independent Google sign-ins for
  one UID with the same integer-second `auth_time` share a replay key. A
  different exchange is rejected; existing tests do not cover independent
  collisions. Angular displays the returned callable error, but a fresh
  provider authentication event after a second is not guaranteed by this
  code. Recommend a clear retry instruction without weakening replay checks.

Property classifications for this review:

| Property | Classification and evidence |
| --- | --- |
| Password verification precedes registration/sign-in replay, including `EMAIL_EXISTS`; replay checks UID, mode, expiry, revocation and 120-second window | Verified by source inspection; the existing assertions were inspected but were not run here. |
| Session creation versus suspension; disabled/account eligibility and revoke-all | Defective: the revoke-all state race above. Transactional creation/suspension conflict handling and millisecond cutoff equality need runtime tests. |
| Google challenge single-use and native replay key | Verified by source inspection; challenge-to-authentication binding is defective as described above. |
| Google reauthentication retains session ID, mode and deadline | Not verified by a current focused backend test. |
| Eight-hour/30-day fixed expiry and supported modes | Verified by source inspection of creation and existing Rules checks; boundary behavior has not been tested in this review. |
| Expired, revoked, malformed, disabled or older-than-cutoff sessions denied everywhere | Defective: the Rules paths described above omit the account-wide cutoff. External Auth disable/state synchronization and listeners remain unverified. |
| Current-device revocation, more-than-500 session revocation and partial failures | Not verified by a current focused backend test; the source loops batches but its failure/interleaving behavior is not established. |
| Cleanup avoids active sessions/security state | Verified by source inspection of query cutoffs and collection selection; concurrent cleanup and backlog behavior were not runtime-tested. |
| All protected callables, public projections and Rules paths | Not verified exhaustively; the index and Rules inventory below are not evidence of every handler's guard. |

The current media flow is narrower than the Phase 0 target:

| Media | Upload | Read and authorization | Status |
| --- | --- | --- | --- |
| Listing/host photos | No upload flow found | Listing projection contains no image field; host display uses initials | Incomplete, not server-mediated |
| Member photo | No upload flow found; profile may contain a URL supplied by the identity provider or member | Opt-in member discovery can render that URL; access depends on its external host and token, not Storage Rules | External URL behavior; privacy and lifetime unverified |
| Community/verification evidence | No media upload or download flow found | No evidence-media access path established | Not implemented/unknown; do not collect identity evidence absent approval |
| Home gallery | Bundled assets | Static Hosting assets | Not member uploads |

Client Storage Rules deny every path; no Storage upload, signed URL or Admin
bucket flow was found in the application or Functions source. Existing
external objects, download-token exposure, and deployed bucket configuration
were not inspected. Phase 0 calls for validated owner-scoped uploads, safe
variants, private evidence and deletion/token handling; an owner-approved
architecture and tests are needed before enabling access.

Current local checks: Angular auth tests passed (4 files, 38 tests);
Functions TypeScript compiled into a separate session directory; Angular app
and spec typechecks passed sequentially with a 768 MiB Node heap; Firebase
configuration/deployment policy tests passed (11); JSON parsing, JavaScript
syntax, Rules parity and `git diff --check` passed. A concurrent unbounded
Angular typecheck was terminated with exit 143; its cause is not established.
The Storage test could not run without the Storage emulator, which was not
started. With about 1.9 GiB available and no swap on a shared host, a production
Angular build was not attempted; it remains unverified for this review.

| Command | Current result |
| --- | --- |
| `./node_modules/.bin/ng test --watch=false --isolate --include=app/core/auth/auth-session-policy.spec.ts --include=app/core/auth/auth.service.spec.ts --include=app/features/authentication/shared/auth-page.component.spec.ts --include=app/features/authentication/shared/auth-page.login.spec.ts` | Passed: 4 files, 38 tests. |
| `./node_modules/.bin/tsc -p functions/tsconfig.json --outDir /home/codespace/.copilot/session-state/9803e44c-3ea1-43f6-9924-32f75506aaae/files/audit-functions-build` | Passed; output was compared with the tracked JavaScript and ignored session module. |
| `./node_modules/.bin/tsc -p tsconfig.app.json --noEmit && ./node_modules/.bin/tsc -p tsconfig.spec.json --noEmit` | Terminated with exit 143 while other checks ran; no cause established. |
| `NODE_OPTIONS=--max-old-space-size=768 ./node_modules/.bin/tsc -p tsconfig.app.json --noEmit && NODE_OPTIONS=--max-old-space-size=768 ./node_modules/.bin/tsc -p tsconfig.spec.json --noEmit` | Passed sequentially. |
| `node --test scripts/generate-firebase-config.test.mjs .github/workflows/deploy-policy.test.mjs` | Passed: 11 tests. |
| `node --test firebase/storage.rules.test.mjs` | Exit 1: Storage emulator host/port missing; no Storage test passed. |
| `env -u FIRESTORE_EMULATOR_HOST -u FIREBASE_AUTH_EMULATOR_HOST GCLOUD_PROJECT=demo-openstay node --test functions/test/sessions.test.mjs` | Exit 1: test explicitly requires Auth and Firestore emulators; no session security test passed. |
| `node --check functions/lib/index.js && node --check functions/lib/auth/sessions.js && node --check functions/test/sessions.test.mjs` | Passed. |
| `node -e "for (const f of ['firebase.json','firebase/firestore.indexes.json']) {JSON.parse(require('node:fs').readFileSync(f,'utf8')); console.log(f + ': valid JSON')}"` | Both parsed. |
| `cmp firestore.rules firebase/firestore.rules` and `git diff --check` | Passed before this documentation update; rerun after final edits. |

Rules inventory from `firebase/firestore.rules`:

- Client-readable with owner/participant or session conditions: `users`,
  `userPrivate`, `hostProfiles`, `hostPrivate` and its `consentEvents`,
  `usernames`, `listings`, `hostingRequests`, `conversations` and `messages`,
  `notifications`, `notificationCounts`, `stayReviews`, `userBlocks/blocked`
  and `reportStatuses`. Direct writes are limited to specific user/private
  profile, username and draft-listing operations.
- `publishedStayReviews` is the explicit public Firestore projection, subject
  to its published-status condition.
- Explicit server-only paths include `profileReviewStats`,
  `verificationCases`, `verificationEvents`, `reports`, `reportRateLimits`,
  `memberSupportRequests`, `userSessions`, `userSecurityState`,
  `authChallenges`, `consumedNativeAuth`, `sessionAttempts`, staff role and
  moderation collections/subcollections, `userRestrictions/items`,
  `auditLogs`, `accountLifecycle`, discovery settings/events and projections,
  community posts/comments/reactions, follows, follow counts, engagement
  operations and notification preferences. `authRateLimits` and all otherwise
  unmatched paths are covered by the final default deny.
- The exported callable and trigger inventory is `functions/src/index.ts`;
  public listing search/detail and the session bootstrap endpoints are
  intentional exceptions to normal existing-session authorization. Triggers
  and scheduled jobs run as service operations, not client sessions. This
  inventory alone does not establish that every handler is correctly guarded.

Legacy tokens lacking `sid` fail current protected checks; the Angular
integration signs the member out when it observes the missing claim. An
approved transition must identify affected users using aggregate or
privacy-preserving operational evidence, announce the change, and let them
sign in again with their password or Google account. Bookings, requests,
conversations and messages are not migrated by reauthentication and should
remain associated with the same UID, subject to existing authorization.
Failed reauthentication needs a support/recovery path. A staged rollout must
explicitly account for any period in which legacy access is permitted; it
must not be described as equivalent to enforced session security. Cutover,
grace-period and recovery decisions require owner approval; none was executed.

**Historical implementation status:** The prior work reported local Auth and
Firestore emulator verification. That evidence is not a current security
sign-off; see the final integrity review above and its limitations.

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

## Previous implemented architecture — historical snapshot; superseded by current status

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

- **Retention & rate limiting (`purgeExpiredSessionRecords`, `authRateLimits`):**
  - `purgeExpiredSessionRecords` (daily scheduled cleanup, bounded 200-doc
    batches) purges expired `authChallenges` (>1h past expiry), `sessionAttempts`,
    `consumedNativeAuth`, `authRateLimits` (>24h), and expired `userSessions`
    (>7d past expiry) without deleting active sessions or `userSecurityState`.
  - `registerWithPasswordSession` and `signInWithPasswordSession` enforce a
    per-email `authRateLimits` window (max 20 attempts per 15 minutes).
- **Storage & other services:**
  - `firebase/storage.rules` unconditionally denies all client reads and
    writes (`allow read, write: if false;`), and no Realtime Database is
    configured. If client Storage access is opened in the future, it must
    either route through server-signed/mediated endpoints or verify session
    validity because Storage Rules cannot natively validate custom per-device
    `userSessions` state without cross-service Rules support.

## Previous adversarial findings — historical snapshot; superseded by current status

| Finding | Severity | Status & Fix Applied |
| --- | --- | --- |
| Unauthenticated `attemptId` replay in `registerWithPasswordSession` | **Critical** | **Fixed & verified:** `registerPasswordSessionHandler` now calls Identity Toolkit (`signUp`, or `signInWithPassword` on `EMAIL_EXISTS` retry) before allowing an idempotent retry; wrong passwords are rejected. |
| Replaying `attemptId` after session revocation or expiry | **High** | **Fixed & verified:** `createOrReplaySessionForAttempt` and `establishGoogleSessionHandler` now enforce `revokedAt == null`, `now < expiresAt`, `createdAt >= revokedBefore`, and a 120s retry window (`SESSION_RETRY_WINDOW_MS`). |
| Session creation racing with `suspendAccount` / `revokeAllUserSessions` | **High** | **Fixed & verified:** `assertAccountEligibleInTransaction` checks `userSecurityState/{uid}` and `users/{uid}` inside the session-creation transaction; `revokeAllUserSessionsHandler` loops batches of 500 to revoke all active sessions. |
| Unbounded session/attempt/challenge growth & missing password rate limit | **Medium** | **Fixed & verified:** Added `purgeExpiredSessionRecords` (bounded 200-doc cleanup) and `authRateLimits` (20 attempts / 15 min per normalized email). |
| Missing `d.mode in ['browser-session', 'remembered']` in `validSessionRecord()` | **Medium** | **Fixed & verified:** Added explicit mode check to `validSessionRecord()` in both `firestore.rules` and `firebase/firestore.rules`. |
| Same-second `auth_time` collision on concurrent Google sign-ins | **Low (documented)** | `consumedNativeAuth` keys by `(uid, authTime)` to block refresh-based replay of a stolen native Google token; concurrent Google sign-ins in the exact same UTC second collide and require retrying after 1 second. |

### 4. Migration, operator prerequisites, and known limitations

- **Forced reauthentication on cutover (awaiting owner approval):**
  Deploying the fail-closed `firestore.rules` and Cloud Functions will
  immediately reject legacy native Firebase tokens that lack a `sid` claim.
  Existing users will be signed out by `AuthService` and must sign in again.
  No production deployment or data migration was performed.
- **Production operator prerequisites:**
  1. Set `OPENSTAY_FIREBASE_WEB_API_KEY` in Cloud Functions runtime environment for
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
