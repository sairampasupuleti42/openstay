# Consolidated Phase 6 and M1-M6 gap report — 2026-12-08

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

## Worktree inventory

Branch `main` remains at `cf8ce9d3b30b6a22d7d3afcac735f6bdd31b2aaf`; no
changes are staged. The following tracked paths were already modified when
this task began, and remain modified:

- `docs/phase-6-session-security-architecture.md`
- `firebase/firestore.rules`, `firebase/firestore.rules.test.mjs`, `firestore.rules`
- `functions/lib/hosting/account-suspension.js`, `functions/package.json`,
  `functions/package-lock.json`
- `functions/src/account/member-profile.ts`, `functions/src/auth/sessions.ts`,
  `functions/src/hosting/account-suspension.ts`, `functions/test/sessions.test.mjs`
- `src/app/core/auth/auth.service.ts`, `src/app/core/auth/auth.service.spec.ts`,
  `src/app/core/errors/backend-error-message.spec.ts`

This task added `docs/phase-6-consolidated-go-gap-report-2026-12-08.md` and
made further changes to the existing session-security report, both Rules
copies and their test, Functions session and suspension sources, tracked
generated suspension output, and session tests. Other pre-existing work was
preserved.
