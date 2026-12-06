# M5 outstanding-issues reconciliation

**Disposition: M5 concluded; release remains NO-GO.** [M5.20](./m5.20-final-m5-phase-completion-and-release-decision.md)
is the authoritative final M5 phase-completion and release-decision record.
This report neither creates another milestone nor authorizes additional
M5.14B/M5.15 work. The separately authorized I03 implementation is recorded
below. Prior reports, approved policies and the new
[decision pack](./m5.14a-outstanding-policy-decisions.md) remain unchanged.

This is a targeted reconciliation, not a new audit or release assessment.
Evidence is local source and historical reports; no runtime, production or
deployment claim is made. Historical passing tests are not tests run for
this report. Priorities order review, not authorization or a release date.

## Classification key

1. **Implemented and verified:** locally implemented with the stated
   historical verification; not necessarily runtime or production verified.
2. **Approved policy, implementation incomplete:** an approved requirement
   is not fully implemented or its implementation needs clarification.
3. **Genuine implementation defect:** a concrete source-level mismatch or
   incorrect result is established; its runtime impact may still be unverified.
4. **Outstanding release verification gate:** required evidence or
   configuration is absent; not itself proof of a defect.
5. **Explicitly accepted/deferred risk:** a limitation or feature is
   documented as deferred; “deferred” does not imply owner acceptance.
6. **Genuine unresolved owner decision:** a specific decision is needed
   before expanding or changing a boundary, or M5.20 explicitly requires it.

## Approved baseline — not new owner decisions

| Scope | Class | Reconciliation and evidence |
| --- | --- | --- |
| Support roles, privacy, lifecycle, retention and aggregates | **1** | [M5.14](./m5.14-support-policy-decision-pack.md) records six approved defaults; [M5.14B](./m5.14b-support-case-management-implementation.md) records local implementation and focused verification. `SUPPORT` alone handles routine support; members see their own message, status and safe timestamps; notes are private; closure is terminal; support content is eligible for deletion 365 days after closure; aggregate buckets have a minimum size of five. M5.12/M5.13 are historical intake-only baselines, not current denials of approved staff access. See the separate conflict and metrics entries below. |
| Sessions and cache | **1** | [M5.19](./m5.19-approved-policy-implementation.md) records locally verified browser-session default, unchecked remember-device opt-in, fixed client deadlines of eight hours/30 days and UID-scoped cache cleanup. Server enforcement is a separate unresolved boundary, not a reason to reopen those defaults. |
| Public-text screening | **1** | M5.19A supersedes M5.19's earlier member-profile implementation gap: [M5.19A](./m5.19a-member-profile-screening-completion.md) records 22 member-profile tests, classifier tests, service tests and typechecks. Heuristic limitations and unverified Rules/callable integration remain separate. |
| UTC eligibility | **1** | M5.19 records UTC date-only eligibility and focused unit verification; server creation and acceptance use UTC and completion is UTC-authoritative. The UI/local-date mismatch is a residual communication issue, not permission to change date semantics. Integration verification remains open. |
| Account and trust/safety protections | **1** | [M5.20](./m5.20-final-m5-phase-completion-and-release-decision.md) retains the 30-day deletion grace/blockers, UID-bound Super Admin, private reporting, reporting limit and independent moderation/appeals. The support worker does not create moderation holds. Local/history evidence does not establish current deployed behavior. |

## Reconciliation of every new-pack decision

The class applies to the actual outstanding part, not to an approved policy
itself. “No action” means no new owner approval is needed to continue the
existing baseline; it does not close M5.20's release gates.

| Pack item | Class | Disposition |
| --- | --- | --- |
| A1 — staff conflicts/unavailable handlers | **1** | I03 implements the separately approved minimum case-party conflict and queue/metrics exclusion locally; other relationships and automatic reassignment are not included. Focused Firestore runtime and callable evidence is recorded under I04; additional contention scenarios remain unverified. |
| A2 — exceptional staff administration | **5** | No exceptional Super Admin support access or recovery bypass is approved. No fresh approval is needed to retain that boundary. Any new exceptional access requires separate approval; recovery remains deferred. |
| B1 — sensitive case content | **5** | Case text is free-form; broader fields, sensitive-case segregation and redaction are unapproved enhancements. Preserve existing minimization and escalation boundaries; no new policy choice is required merely to retain them. See **I12** for residual exposure. |
| B2 — member responses | **5** | Explicitly deferred. Existing member visibility and private notes are approved; `waiting_for_member` stays unavailable. Approval is required only if a reply mechanism is pursued; see **I10**. |
| C1 — reopen/escalate | **1** | Terminal closure and new-case follow-up are already approved. No reconfirmation is needed; reopening or a new privileged escalation would require explicit replacement/approval. |
| C2 — support intake quota/SLA | **5** | M5.12 leaves support-specific abuse limits and service targets unresolved; existing bounded/idempotent intake remains. A new quota or SLA requires approval only if pursued; never import the reporting limit. |
| D1 — cross-domain investigation | **5** | Explicitly deferred. Existing read-only, issue-scoped boundary does not authorize cross-domain lookup or privileged changes. New scope needs approval only if pursued; see **I10**. |
| E1 — account deletion/support identifiers | **6** | M5.20 explicitly leaves open UID de-identification, open/legacy cases, audit linkage and timing. Existing grace and 365-day support rule remain approved. See **I08**. |
| E2 — support legal holds | **6** | M5.20 explicitly leaves authority/workflow unresolved. Moderation holds cannot be reused, and no existing support hold is claimed. See **I09**. |
| F1 — audit coverage/reasons | **5** | Existing successful-event audit and separate retention are implemented. I03 adds separately approved minimal conflict-denial records and a locally verified retention sweep. Reason-code redesign and other denial logging remain proposals. Free-text reasons can contain sensitive data; see **I12**. |
| F2 — audit access/integrity | **4** | Current deployed IAM, audit integrity, backups and operational review are not evidenced; append-only export is a proposal, not an already approved policy. See **I06**. Changes to access, retention or exports require separate approval. |
| G1 — metrics/privacy | **1** | Existing five-case threshold and fixed metrics are approved, not fresh choices. The mixed-snapshot defect is fixed and covered by focused local and Firestore runtime tests; a forced runtime metrics retry remains unverified. Aging remains deferred. |
| R1 — shared-device/session boundary | **6** | Default, opt-in and durations are approved and locally implemented. M5.20 separately requires an owner decision on accepting client-only expiry or authorizing a server-enforced design. See **I01**. |
| R2 — screening/review | **5** | Approved screening is implemented and unit-verified; residual heuristic limitations are documented, not guaranteed away. No new owner decision is needed to keep it. Human-review expansion needs separate approval only if pursued; runtime evidence is **I04**. |
| R3 — UTC/local dates | **1** | UTC behavior is approved and unit-verified; do not request renewed approval of it or change it. Exact UTC-midnight runtime verification remains outstanding; optional copy changes are not a policy prerequisite. |
| Pack's staged M5.14B/M5.15 plan | **5** | Paused by the current instruction. It is not an approved sequence or a new milestone; this report is a closure register only. |

## Prioritized outstanding-issues closure register

### I01 — Server-side session expiry boundary

- **Priority / class:** P0 / **6** — unresolved owner decision and M5.20
  NO-GO contributor; the client behavior itself is class 1.
- **Evidence:** [M5.20 session assessment](./m5.20-final-m5-phase-completion-and-release-decision.md#5-authentication-and-session-security-assessment),
  [M5.19](./m5.19-approved-policy-implementation.md),
  [auth service](../src/app/core/auth/auth.service.ts) and
  [session policy](../src/app/core/auth/auth-session-policy.ts).
- **Impact:** A modified client or copied, otherwise valid token may reach
  authorized callables after the application's local deadline; global token
  revocation is not per-device revocation.
- **Required action:** Owner explicitly accepts the client-only residual
  boundary or authorizes a separately designed server-enforced per-session
  architecture. Do not change the approved eight-hour/30-day defaults or
  unchecked remember-device control by implication.
- **Dependencies:** Owner decision; architecture, security and rollout
  review if enforcement is selected.
- **Focused closure evidence:** Document the selected risk posture; if
  enforcement is approved, verify per-mode expiry at callable authorization,
  copied-token rejection, refresh, concurrent devices, sign-out/revocation,
  storage failures and recovery. Acceptance is not evidence of server
  enforcement and does not by itself reverse NO-GO.
- **Owner approval:** **Yes** for the choice and any new architecture.

### I02 — Support metrics mix snapshots

- **Priority / class:** P1 / **1** — implementation corrected and
  focused-regression-verified locally; additional Firestore runtime
  retry verification remains outstanding.
- **Evidence:** The earlier [metrics implementation](../functions/src/support/member-support.ts)
  independently read status counts and later assigned counts, then computed
  `unassigned = openCases - assigned`; [M5.14 metrics approval](./m5.14-support-policy-decision-pack.md#decision-f--operational-visibility)
  requires suppression of buckets smaller than five.
- **Impact:** Inconsistent counts can report a phantom workload and fail to
  suppress an actually small group. For example, an initial snapshot of five
  in each open status yields 15 open, with five closed; if six unassigned
  open cases close before assigned counts are read, five assigned and four
  unassigned remain, but the code derives ten unassigned and can return
  `available: true`. This is a source-derived interleaving, not a runtime
  test or a claim that it occurred in production.
- **Required action:** Keep all authorization, count queries, suppression
  decisions and audit writes in the same Firestore transaction. This is now
  implemented in source. Independently evaluate the separate authorization
  window against real Firestore transaction semantics; no separate
  authorization defect was demonstrated.
- **Dependencies:** Compatible consistent aggregation strategy and
  conflict-scope resolution in I03; no new metric or audience.
- **Focused closure evidence:** Local focused tests reproduce the former
  mixed-snapshot result, verify transaction retries recalculate suppression
  after a matching case changes, cover assigned/unassigned 4/5 thresholds,
  assert all eight aggregate reads use `transaction.get`, and assert one
  audit record after a successful retry and none after authorization is
  revoked. Focused test and typecheck pass. Those retry tests use a fake
  transaction; I04 also records callable and concurrent Firestore evidence,
  but does not demonstrate a forced metrics retry.
- **Owner approval:** **No** for a fix preserving approved policy; **yes**
  for new scope, audience or thresholds. Test environment authorization is
  separate.

### I03 — Missing support conflict checks

- **Priority / class:** P1 / **1** — the four owner-approved decisions are
  implemented and focused-regression-verified locally, including the
  Firestore runtime and callable checks recorded under I04.
- **Evidence:** [M5.14 staff access](./m5.14-support-policy-decision-pack.md#decision-a--staff-access)
  states assignment does not replace case-conflict checks;
  [support operations](../functions/src/support/member-support.ts) now
  compare the actor or proposed assignee with the stored `memberUid`.
- **Implemented scope:** Self-conflicted cases are excluded from queue pages
  and metrics; detail, notes and mutations are denied. A case cannot be
  assigned to its member. Eligible non-conflicted staff retain queue-wide
  triage and transaction-serialized reassignment; status and note creation
  remain assigned-handler-only. No automatic reassignment, exceptional
  access, additional relationship categories or assignee precondition is added.
- **Focused closure evidence:** The two focused support spec files pass
  locally, covering pagination and foreign cursors, direct and mutation
  denials, exact three-field denial payloads, eligibility, reassignment,
  transaction retries and committed audits, consistent conflict-filtered
  metrics, and four/five suppression boundaries. Functions TypeScript and
  syntax/diff checks pass. These are fake-Firestore tests, not runtime proof.
- **Audit retention:** The approved denial record still contains only
  `actorUid`, `action` and `outcome`. The trust-safety retention worker now
  separately scans up to 50 records per denial action per invocation and
  checks the 365-day interval using Firestore `createTime` and server
  `readTime`. Each page's deletions and its cursor in the server-only
  `retentionWorkerState/supportConflictDenials` document commit atomically.
  Malformed records are retained and reported with aggregate diagnostics;
  recognized denial actions bypass the ordinary `retentionAt` purge path.
  The sweep returns a per-action `mayHaveMoreAfterCursor` result and logs
  full pages without identifiers or record contents. A full page may have
  more records; a partial page reaches the current scan end, not proof of
  zero backlog, since inserts can occur before the cursor.
  The two focused support spec files pass 36 local tests; fake-Firestore
  tests cover expiry boundaries, malformed records, per-action full and
  partial/empty page reporting, privacy-safe logs, pagination/wraparound,
  retries, concurrent workers, failed commits, and existing audit/hold
  behavior. The five cursors add operational state, not audit payload
  fields; no retention period or hold policy changed.
- **Dependencies:** Additional runtime verification remains for contention,
  expired-record deletion, index availability and retention sweep throughput.
  Focused pagination, metadata, metrics and contention evidence is recorded
  under I04. Queue scanning and querying all of
  the actor's cases can increase transaction reads. The existing unbounded
  retention work runs before the bounded sweep and could delay it; sweep
  throughput and malformed-record backlog require monitoring. Records whose
  action is absent or not allowlisted are not discovered by this sweep.
- **Owner approval:** The four decisions for this implementation are approved;
  no additional approval was sought or implied for broader conflict categories.

### I04 — Local Rules and Functions runtime evidence

- **Priority / class:** P0 / **4** — I04 locally closed for the corrected
  callable-only security verification; M5.20 release gates remain open.
- **Evidence:** [M5.20 runtime status](./m5.20-final-m5-phase-completion-and-release-decision.md#8-firestore-and-storage-rules-runtime-verification),
  [M5.19A verification](./m5.19a-member-profile-screening-completion.md#4-verification),
  [support tests](../functions/test/support-case-management.spec.mjs).
  Local unit and type checks do not prove Rules/callable integration.
- **Impact:** Unauthorized access, broken privacy boundaries, worker or
  date/screening integration failures could remain undiscovered.
- **Required action:** Verify direct client denials, authorized and denied
  callable access, checkpoint protection, and audit/legal-hold protection
  against the local demo emulators. The focused evidence below satisfies the
  corrected I04 security-boundary criteria; the broader M5.20 named suites
  and other runtime limitations remain separately outstanding.
- **Dependencies:** Explicit emulator authorization, safe local test
  environment and non-production project; generated-output safety.
- **Focused closure evidence:** Record exact commands, environment, outcomes
  and failures; cover owner-scoped support, staff restrictions, private
  notes, retention/holds, profile screening and UTC midnight/date edges.
  Do not claim production verification from an emulator pass.
- **2026-12-06 initial focused local evidence:**
  Auth, Firestore and Storage emulators ran only on loopback with project
  `demo-openstay`, an isolated temporary configuration and freshly compiled
  temporary Functions output. No export or production resource was used.
  Focused Node test runs passed: support runtime **3**, existing retention,
  host-profile and export **13**, selected Firestore Rules **15** including
  nested tests, Storage Rules **1**, and selected client/UTC/checkout
  integration **3**. The Rules cases exercise owner/other/anonymous access
  and direct reads, queries and writes against support, notes, audit, holds
  and retention checkpoint state. The support runtime cases exercise I03
  conflict denial, handler authorization, restrictions, metrics suppression
  and new-document retention metadata and pagination.
  Two existing date tests needed fixture corrections: a checkout fixture
  attempted to create an already-past stay, and a UTC test stalled during a
  Firestore call while the process clock was replaced. Creating a valid stay
  first and then backdating its stored test fixture preserves server policy;
  both focused tests passed on retest.
- **Focused commands:** From the temporary staging directory, the Firebase CLI
  was run with `emulators:exec --config firebase.json --project demo-openstay`
  and `--only auth,firestore,storage` for the first group; subsequent retests
  used `--only firestore`. The test commands were:
  ```text
  node --test --test-concurrency=1 functions/test/support-firestore-runtime.test.mjs
  node --test --test-concurrency=1 functions/test/trust-safety-retention.test.mjs functions/test/host-profile.test.mjs functions/test/data-export.test.mjs
  node --test --test-concurrency=1 --test-name-pattern="account profiles|trust and safety records|support, audit|private profiles are readable|host private state|moderation state" firebase/firestore.rules.test.mjs
  node --test firebase/storage.rules.test.mjs
  timeout 90s node --test --test-concurrency=1 --test-name-pattern="host profile document reads remain private|arrival eligibility uses the server UTC date|confirmation requires checkout" functions/test/host-participation.test.mjs functions/test/hosting-requests.test.mjs functions/test/stay-completion.test.mjs
  ```
  The support test was rerun after adding restricted/inactive staff cases.
  Functions were compiled with `tsc -p functions/tsconfig.json --outDir`
  targeting only the temporary directory; Rules copies compared byte-identical.
- **Final focused security verification — I04 locally closed:** The two
  tests in [support-client-runtime.test.mjs](../functions/test/support-client-runtime.test.mjs)
  passed **2/2** and the test and emulator processes exited successfully.
  Auth, Firestore and Functions emulators used loopback and `demo-openstay`;
  temporary configuration, isolated credentials environment and temporary
  Functions compilation were used. The emulator used host Node 24 rather
  than the Functions manifest's Node 22. Earlier 35 passing tests were not
  rerun. No production code, Rules or approved policy changed.

  The first test is **“support client SDK cannot bypass Rules; callable
  access enforces owner, staff and conflict boundaries”**; the second is
  **“clients cannot create, read, modify or delete checkpoint, audit or
  legal-hold state”**. Expected and actual results were:

  | Test | Client identity | Operation | Expected / actual |
  | --- | --- | --- | --- |
  | First | Anonymous, case owner, unrelated member, active SUPPORT and handler | Direct Firestore case/note get, list, case create/delete, assignment/status update and note write, including the staff member's own case | Denied / denied |
  | First | Anonymous; unrelated member | Callable queue; case detail, notes, assignment, status and metrics | Unauthenticated or permission denied / same |
  | First | Case owner; unrelated member | Callable own history; foreign history cursor | Owner sees own case, other sees none; foreign cursor rejected / same |
  | First | Active unrestricted SUPPORT, not assigned | Callable queue, detail, note reads and metrics | Other case visible, self case excluded, metrics suppressed below threshold / same |
  | First | Conflicted SUPPORT; other eligible handler | Callable self detail, notes, assignment, status, note creation; assignment to case member | Denied, assignment unchanged / same |
  | First | Unassigned SUPPORT; then assigned SUPPORT | Callable status/note writes, then assignment, note and status | Writes denied before assignment and allowed after / same |
  | First | Restricted, suspended-account or inactive-role SUPPORT | Callable detail | Denied / denied |
  | Second | Anonymous, members, SUPPORT and handler | Direct checkpoint create while absent; get, set, update, delete and collection list after creation | Denied, state unchanged / same |
  | Second | Anonymous, members, SUPPORT and handler | Direct audit, moderation case, legal-hold event/operation reads and writes; audit/hold queries and creation attempts | Denied, seeded state unchanged / same |

  Direct Firestore Rules intentionally permit **no** client case or
  audit/hold access, including for staff. The owner clarified that this
  denial is the expected behavior and that authorized support access must
  be verified through callables. The client tests above exercise actual
  callable transport, not a direct Firestore read or an Admin SDK bypass.
  The earlier
  `case legal holds are independent, audited, and pause linked retention
  cleanup` server-runtime test separately verified authorized hold behavior
  and rejected an unauthorized actor.

  The final command, from the isolated staging directory with an empty HOME
  and demo-project environment, was:
  ```text
  firebase emulators:exec --config firebase.json --only auth,firestore,functions --project demo-openstay 'timeout 150s node --test --test-concurrency=1 functions/test/support-client-runtime.test.mjs > client-verified.log 2>&1'
  ```
- **Additional contention evidence:** The Firestore-only `demo-openstay`
  emulator passed **2/2** tests in
  [support-contention-runtime.test.mjs](../functions/test/support-contention-runtime.test.mjs)
  and exited cleanly. `concurrent case ownership changes cannot produce mixed
  support metric buckets` ran three races and accepted only the valid
  pre-change aggregate or the suppressed post-change result. It does not
  force a particular interleaving or demonstrate a metrics retry.
  `overlapping denial sweeps advance consecutive full pages through one
  checkpoint` ran two workers against 101 newly created records; both full
  pages advanced through the shared checkpoint, the partial page wrapped,
  and all records remained. That run observed 11 transaction callback
  attempts for 10 page transactions, including one retry; expiry deletion
  was not tested. No retention or authorization behavior changed.
  The command, from isolated staging with an empty HOME, was:
  ```text
  firebase emulators:exec --config firebase.json --only firestore --project demo-openstay 'timeout 150s node --test --test-concurrency=1 functions/test/support-contention-runtime.test.mjs > contention-final.log 2>&1'
  ```
- **Remaining limitations:** Local closure does not claim that all
  M5.20 named suites or browser journeys have run. Exact UTC-midnight
  runtime transition, a forced metrics retry, other contention scenarios,
  deletion of genuinely 365-day-old denial records, deployed indexes and
  scheduler throughput remain unverified. Production Rules, IAM, App Check
  and operational recovery are not established. M5.20 remains **NO-GO**.
- **Owner approval:** **Yes** for emulator execution in this context.

### I05 — App Check and deployed Firebase configuration

- **Priority / class:** P0 / **4** — M5.20 release gate.
- **Status: OPEN.** Local implementation corrections and focused checks
  are complete; they do not establish live registration, enforcement or
  release readiness.
- **Evidence:** [M5.20 security assessment](./m5.20-final-m5-phase-completion-and-release-decision.md#6-app-check-and-firebase-security-assessment);
  its historical report describes an empty site key in a configuration
  file absent from the present workspace. The current ignored
  [generated configuration](../src/environments/firebase-config.generated.ts)
  contains a nonempty site key, read via
  [environment configuration](../src/environments/environment.ts);
  [the generator](../scripts/generate-firebase-config.mjs) obtains it from
  the environment. The local key passes the structural check; this is not
  proof of validity, provenance, provider registration or availability in
  another build environment.
- **Local corrections:** [app-check-config.ts](../src/app/app-check-config.ts)
  rejects missing, obvious placeholder and structurally invalid keys outside
  emulator mode; a plausible key is not proof of registration. The 40-character
  length is consistent with [Google's reCAPTCHA documentation](https://docs.cloud.google.com/recaptcha/docs/keys).
  [app.config.ts](../src/app/app.config.ts) initializes App Check before the
  Firestore connection probe and propagates validation/initialization failures.
  It uses the Firebase SDK directly: the installed AngularFire App Check
  provider automatically sets the debug flag in development or on localhost,
  even without an explicit application debug configuration. The native
  initialization avoids that implicit behavior. It does not prevent an
  external script from setting the SDK's global debug flag.
- **Local identity and separation:** The generated project's ID matches the
  default Firebase alias, the web app ID's project number matches the messaging
  sender ID, and the database ID matches `firebase.json`. This checks internal
  consistency, not live project/app registration. Both environment files
  currently use the same generated configuration with emulators disabled, and
  the development alias equals the default alias. Development is therefore not
  isolated by default; an owner must supply and validate an appropriately
  separated development configuration rather than assuming these are separate
  projects. No project identity was changed.
- **Debug isolation:** The generator writes a fixed configuration whitelist;
  the local environment and generated file are ignored. A tracked-file search
  found no App Check debug-token references before the focused test addition.
  The new generator test confirms debug environment variables are not emitted.
  This does not exclude external script injection, untracked files, or a token
  registered in Firebase.
- **Local enforcement evidence:** `functions/src/app-check.ts` enables
  `enforceAppCheck` unless `FUNCTIONS_EMULATOR` is exactly `true`; inspected
  callable options use it. The focused Functions tests exercise the tracked
  `functions/lib/app-check.js`, which matches this source expression. This is
  configured source evidence, not proof of deployed enforcement. Firestore and
  Storage App Check enforcement cannot be established from the Rules files.
- **Focused verification:** `vitest run src/app/app-check-config.spec.ts
  --reporter=verbose` passed 5 tests: rejection of missing, placeholder and
  invalid keys; acceptance of structurally plausible keys and emulator use;
  App Check before Firestore; failure propagation; and browser/emulator
  gating. `node --test scripts/generate-firebase-config.test.mjs
  functions/test/app-check-config.test.mjs` passed 5 tests: environment
  precedence, missing configuration, debug-config exclusion, and Functions
  enforcement outside/inside the emulator. Direct `tsc --noEmit` checks for
  Angular app, Angular specs and Functions passed.
- **Startup wiring evidence:** `vitest run src/app/app.config.spec.ts
  src/app/app-check-config.spec.ts --reporter=verbose` passed 8 tests,
  including three actual Angular environment-injector tests: App Check runs
  before the Firestore probe without setting the debug flag; invalid keys
  fail before the probe; and initialization errors propagate before the
  probe. Firebase calls are mocked and the DOM is simulated; these tests do
  not verify real SDK token issuance, real browser startup or deployed
  endpoints. The Angular specs TypeScript check passed again.
- **Files changed for I05:** `src/app/app-check-config.ts`,
  `src/app/app.config.ts`, `src/app/app-check-config.spec.ts`, `src/app/app.config.spec.ts`,
  `scripts/generate-firebase-config.test.mjs`, and this reconciliation entry.
- **Impact:** Live provider, token issuance, callable enforcement, deployed
  Rules/indexes/functions, Auth and scheduler/IAM remain unknown. Neither
  an empty current key nor remote misconfiguration is established.
- **Required action:** Authorized environment owner supplies valid target
  configuration (including a registered, domain-authorized site key for each
  intended environment) and separately verifies provider/domain, token
  issuance and enforcement for Functions, Firestore and Storage, deployed
  artifacts/indexes, Auth and scheduled-job identity.
- **Dependencies:** Owner-provided configuration and explicit production
  access authorization; no secrets in repository.
- **Focused closure evidence:** Record authorized environment-specific
  evidence of valid App Check tokens and rejected invalid requests, matching
  deployed versions/indexes and healthy scheduler/IAM; preserve safe logs.
- **Owner approval:** **Yes**, for target configuration and live access.

### I06 — Monitoring, audit integrity, backup and recovery

- **Priority / class:** P1 / **4** — M5.20 operational gate.
- **Evidence:** [M5.20 operational readiness](./m5.20-final-m5-phase-completion-and-release-decision.md#12-operational-readiness)
  and [retention implementation](../functions/src/trust-safety/retention.ts).
  Protected client Rules and a 365-day audit deadline do not prove privileged
  IAM isolation, immutability or deployed backup/retention settings.
- **Impact:** Undetected failures or unauthorized access, evidence loss,
  inability to restore or roll back, and excessive retention of private
  information are possible.
- **Required action:** Assign operational ownership, review existing audit
  readers/IAM and privacy-safe logs; establish alerts, backup/restore,
  incident and rollback runbooks and independently review integrity needs.
  Do not presume a new audit export or retention period is approved.
- **Dependencies:** Authorized environment owner, agreed access, backup
  scope/retention and recovery objectives.
- **Focused closure evidence:** Exercise alerts and escalation, restore and
  verify data to approved objectives, rehearse rollback and incident
  handling, and document audit access and integrity controls with sensitive
  data minimized.
- **Owner approval:** **Yes** for operational owners/objectives, production
  access and any new audit retention/export/access policy.

### I07 — End-to-end and human accessibility/device verification

- **Priority / class:** P1 / **4** — M5.20 release gate.
- **Evidence:** [M5.20 journey/accessibility assessment](./m5.20-final-m5-phase-completion-and-release-decision.md#13-critical-member-journey-results).
  The historical Angular suite passed; browser-to-callable-to-Rules journeys
  and human device/accessibility review were not completed.
- **Impact:** Broken critical journeys or inaccessible flows may remain
  undetected despite passing component tests.
- **Required action:** Perform authorized end-to-end member/staff journeys
  and manual keyboard, screen-reader, zoom, contrast, mobile and device
  checks, including support/privacy and account-deletion flows.
- **Dependencies:** Authorized test environment and reviewers; I04/I05 as
  appropriate to the environment.
- **Focused closure evidence:** Record journey, device, assistive technology,
  expected/actual results and remediation/retest of failures; do not claim
  full compliance solely from automated results.
- **Owner approval:** **Yes** for environment access and release review;
  no policy change is required to perform a permitted local review.

### I08 — Support identifiers after account deletion

- **Priority / class:** P1 / **6** — explicit M5.20 owner/legal decision.
- **Evidence:** [M5.20 deferred decisions](./m5.20-final-m5-phase-completion-and-release-decision.md#17-deferred-policy-decisions),
  [M5.14B](./m5.14b-support-case-management-implementation.md),
  [account lifecycle](../functions/src/account/account-lifecycle.ts).
- **Impact:** Support records may retain a direct member UID and identifying
  content after account erasure; premature removal can disrupt open cases,
  audit traceability or evidence.
- **Required action:** Decide deletion timing, open/closed and malformed
  legacy handling, remaining content/identifier and audit linkage, and any
  hold interaction. No migration until approved; preserve the 30-day grace
  and 365-day post-closure rule.
- **Dependencies:** Owner/legal/governance review and I09 interaction.
- **Focused closure evidence:** An approved decision plus independently
  reviewed retry-safe handling; verify grace/cancellation, open/legacy
  cases, audit minimization and unchanged approved closure deadlines.
- **Owner approval:** **Yes**, including any policy replacement.

### I09 — Support legal holds and evidence preservation

- **Priority / class:** P1 / **6** — explicit M5.20 owner decision; the
  absent feature is deliberately deferred, not a defect against an approved
  support hold policy.
- **Evidence:** [M5.20 deferred decisions](./m5.20-final-m5-phase-completion-and-release-decision.md#17-deferred-policy-decisions),
  [support retention worker](../functions/src/support/retention.ts).
  The worker has no support-hold check; deployed scheduler status is unknown.
- **Impact:** Due closed support content may be deleted under the existing
  policy and cannot be assumed preserved by moderation holds.
- **Required action:** Decide whether to authorize a support-specific hold,
  its authority, scope, access, release/audit and an interim preservation
  procedure; involve legal/governance where appropriate. No automatic reuse
  of moderation authority or change to retention.
- **Dependencies:** Owner/legal decision and any authorized operational
  procedure; I08 for account-erasure interaction.
- **Focused closure evidence:** If approved and implemented, independently
  verify hold creation/release authorization and auditing, concurrent
  note/case purge and account-erasure races, retry behavior, preservation
  and deletion after release. Until then, explicitly retain deferral.
- **Owner approval:** **Yes** for a support hold or interim process.

### I10 — Other deferred support features

- **Priority / class:** P2 / **5** — explicitly deferred, not incomplete
  approved functionality.
- **Evidence:** [M5.20 support governance](./m5.20-final-m5-phase-completion-and-release-decision.md#11-trust-and-safety-and-support-governance-assessment)
  and [M5.14B](./m5.14b-support-case-management-implementation.md).
- **Impact:** No member reply, cross-domain investigation or aging metric;
  members may need a new request and staff may need existing authorized
  referrals. Enabling these without policy would expand privacy/authority.
- **Required action:** Keep deferred; do not enable
  `waiting_for_member`, cross-domain access or aging metrics. Consider only
  if a future owner explicitly requests and approves scope.
- **Dependencies:** Separate policy/design approval only if pursued.
- **Focused closure evidence:** Verify existing callables deny or do not
  expose the deferred capabilities; if later approved, verify separate
  member/internal visibility and domain permissions.
- **Owner approval:** **No** to retain deferral; **yes** to add features.

### I11 — Historical approval-record wording

- **Priority / class:** P2 / **6** — M5.20 requests governance
  reconciliation, not a new vote on already approved policy.
- **Evidence:** [M5.18](./m5.18-policy-privacy-owner-decision-pack.md)
  says proposed/pending and recommends a different session default;
  [M5.19](./m5.19-approved-policy-implementation.md) records the later
  explicit approval/instruction; [M5.20](./m5.20-final-m5-phase-completion-and-release-decision.md#17-deferred-policy-decisions)
  preserves this history. M5.20's recovery shorthand does not establish
  an approved recovery authority; [M5.9](./m5.9-community-moderation-appeals-decisions.md)
  explicitly defers recovery.
- **Impact:** Readers could mistake superseded proposals for active policy
  or assume recovery and exceptional access already exist.
- **Required action:** Preserve historical documents; have the owner or
  authorized governance custodian record provenance and resolve wording
  without altering the approved default or claiming new recovery authority.
- **Dependencies:** Owner/governance confirmation of historical record,
  not a new choice of session, screening or UTC policy.
- **Focused closure evidence:** An auditable reconciliation references the
  existing approval, dates/authority where available, superseded M5.18
  wording and deferred recovery boundary.
- **Owner approval:** **Yes** for authoritative provenance/record
  reconciliation; **no** to reconfirm approved policy as a precondition.

### I12 — Residual privacy and operational limitations

- **Priority / class:** P2 / **5** — documented/deferred risks, not
  automatically accepted as release risk.
- **Evidence:** [M5.20 privacy assessment](./m5.20-final-m5-phase-completion-and-release-decision.md#10-data-privacy-public-text-screening-and-retention),
  [M5.12 intake decisions](./m5.12-platform-operations-member-support.md#unresolved-data-and-governance-decisions),
  [support operations](../functions/src/support/member-support.ts).
- **Impact:** Heuristics can miss or falsely flag text, do not screen images
  or retrospectively rescan content; free-text cases/reasons may contain
  private information; repeated aggregate observations can enable inference;
  no support-specific quota or SLA is established.
- **Required action:** Maintain existing safeguards and privacy-safe
  operational monitoring; separately assess material exposure and escalate
  through existing authorized workflows. Do not assert perfect screening,
  invent quotas, audit policy, human-review powers or owner acceptance.
- **Dependencies:** I02/I04/I06 for actual metrics, runtime and operational
  evidence; any new human-review, quota or audit policy requires separate
  decision if pursued.
- **Focused closure evidence:** Record risk ownership and any explicitly
  authorized acceptance; verify safe errors/logs and existing report path,
  and review repeated metric observations without inferring that a
  five-case threshold eliminates all disclosure.
- **Owner approval:** **No** to retain documented deferral; **yes** for
  release risk acceptance or new policy/capability.

## Release boundary and verification of this report

The register does not grant authorization to run emulators, access
production, deploy, migrate, commit or push. A future release decision is
separate and cannot be inferred from resolving any single item. M5.20's
**NO-GO** remains in force. No application, schema, rules, policy or existing
decision was changed by this reconciliation.
