# Phase 6: Review Moderation and Session Reliability

## Outcome

This implementation adds report-originated review moderation while preserving immediate anonymous rating-only publication. It also hardens client authentication initialization and token refresh without changing the fixed application-session deadlines or enabling persistent sign-in by default.

The historical M5.20 NO-GO release decision remains unchanged. These local checks do not constitute release approval.

## Review moderation

- Review reports are accepted only from the review subject. The server verifies the private review, anonymous public projection, completed stay, and participant identities. Idempotency, duplicate detection, and a per-member rate limit protect report intake. A report creates or updates a case; it does not hide a review or restrict an account.
- Staff queue, case, and action paths require active, unrestricted staff authorization and apply case conflict checks. Review hide/restore is case-linked and transactional, with validated state transitions, idempotency, concurrency protection, audit records, rating-aggregate updates, and generic author notifications. Review moderation does not apply account restrictions.
- Public projections remain anonymous and rating-only. Hiding removes the projection but preserves the review and moderation history.
- Authors have 30 days to submit one appeal per decision. Reviewers must be independent of the original decision maker and case conflicts. An overturned review appeal restores the projection and rating aggregate without erasing the original decision or audit history.
- Review content and content-bearing review-case material have a hard 180-day deadline after closure; an active legal hold does not extend it. At that deadline the worker deletes hidden review text, reports, case notes, hold-event detail, and content-bearing appeal evidence. A pending appeal may retain only the minimum linked decision metadata needed to finish processing; a later overturn cannot restore content that has already been deleted.
- Compact appeal/decision audit metadata has its own 365-day retention period. Only a valid, authorized, active review-specific hold can preserve that compact metadata past expiry. Hold release makes expired compact metadata eligible for cleanup. Review-case holds require an active, unrestricted Super Admin and are audited and retry-safe.
- Data export includes the requesting member's own review while it exists and the safe outcome/status and decision timestamp from valid linked compact metadata, including after the review and original appeal documents have been deleted. It omits review text after deletion, `decisionReason`, reporter identities, hold details, staff notes, evidence, and investigation material; existing authorization, pagination, and byte limits remain in place.

## Authentication and session reliability

The client previously treated any `getIdTokenResult()` failure as an invalid session and signed the user out. A temporary token/network failure could therefore discard an otherwise valid signed-in state; subsequent authenticated actions could receive an unauthenticated response and show a sign-in prompt. The shared error mapper also had broad message matching that could classify unrelated errors as authentication failures.

The client now waits for Firebase Auth initialization before app actions, checks the current Firebase user and fixed application-session metadata, obtains a current token through Firebase's `getIdToken()` refresh behavior, and rechecks the UID before returning the user. Recoverable token-result failures no longer cause automatic sign-out. Firebase-confirmed expired/revoked sessions and reached application deadlines still invalidate the session. Account changes and sign-out continue to clear that identity's private cache. App Check, permission, and network failures retain distinct error handling; no unsafe write retry was added.

The precise cause of the reported live incident cannot be confirmed without runtime telemetry or reproducing it in an approved test environment. The client defect above is present in the prior code and is a concrete path to a repeated sign-in prompt; this change does not claim that every reported occurrence was caused by it.

Session policy remains unchanged: browser-session-only by default with an 8-hour fixed maximum; remembered-device persistence only by explicit opt-in, with a 30-day fixed maximum. Deadlines do not slide. Expiry is enforced client-side, so it is not a server-enforced session deadline and remains subject to client limitations.

## Indexes and rules

Composite indexes support the authenticated author's bounded compact-history query (`auditLogs.targetUid` + `action`) and the exact-review history lookup (those fields plus `reviewId`). Firestore Rules were not changed; `firestore.rules` and `firebase/firestore.rules` remain identical. Deployed index availability was not verified.

## Verification

Passed:

- `npm --prefix functions run build`
- `npm run typecheck`
- `npm run build`
- Focused Angular tests: 6 files, 46 tests passed (`auth.service`, `auth-session-policy`, backend error mapping, data export, request pages, and trust report page).
- `npm run test:config`: 5 tests passed.
- `node --check` on the four changed Functions test files.
- `git diff --check`, Firestore Rules copy comparison, and JSON parsing of `firebase/firestore.indexes.json`.

Functions moderation, retention, export, and Firestore Rules integration tests require Firebase emulators. They were not run because emulator use was not approved. Production/runtime verification—including confirmation of the original session-expiry incident and deployed index availability—remains outstanding. No production Firebase access, deployment, or release approval occurred.

## Change grouping

Implementation source changes are in Angular auth/error handling, trust-safety and export services, review reporting/moderation/appeals/retention Functions, hosting request projections, and Functions exports. Focused tests cover session refresh and expiry, error mapping, review reporting/moderation, appeals, retention, export privacy, and review-report UI. The generated `functions/lib` files were produced by the Functions build and were not manually edited.

The worktree also contains pre-existing dashboard-accuracy changes. Those changes were preserved and are not attributed to this implementation.

## Review legal-hold and retention correction

The review-case legal-hold validation mistakenly rejected cases containing the
expected author and subject in `conflictUids`. The hold operation now uses the
same review-case validation and actor-conflict check as case access. An active,
unrestricted, independently authorized Super Admin remains required; community
moderators do not gain legal-hold authority. Hold updates, operation keys,
events, and audits remain transactional and idempotent.

Review-case retention is based on the fixed 180-day deadline from `closedAt`,
not the generic 730-day appeal policy. Closure assigns that deadline to linked
review content and operational records, including pending appeals and their
operations. Open cases remain ineligible for cleanup. A pending appeal is not
treated as a completed decision: at the deadline its free-text reason, evidence,
and event details are removed, while only its linked pending status and
decision identifiers remain until a decision is recorded. If the review content
has already been deleted, an overturn fails safely rather than restoring
missing content. Generic community appeal and support retention are unchanged.

At 180 days the worker deletes hidden review text, reports, appeal evidence,
case notes, legal-hold event details, and associated content-bearing records
regardless of a legal hold. Ordinary published reviews without a moderation
case are not purged. Before deleting review decisions, decided appeals, and
case/hold audit events, the worker transactionally retains only validated
identifiers, enum outcomes, and timestamps in compact audit records. These
records use `reviewCaseId` and a separate 365-day retention period from their
creation. A legal hold may preserve only correctly linked compact appeal and
decision records past their 365-day deadline. Compact case-status and
legal-hold event summaries follow ordinary 365-day cleanup. A hold never
preserves review content or evidence; releasing it restores normal cleanup for
eligible held records.
The review-deletion audit remains non-expiring. Pending review cases with
compact appeal metadata retain a minimal case shell with the review, author,
subject, close time, and hold status needed for authorized decision/hold
validation; reporter/conflict arrays, request linkage, assignment, and
resolution detail are scrubbed.

The 30-day appeal deadline remains **inclusive**: submission and member-facing
eligibility allow the exact deadline instant and reject the next millisecond.
Both use the notification timestamp, falling back to decision creation time.

This correction does not migrate previously decided review appeals whose case
or related records already have an extended retention timestamp. Those records
may remain beyond 180 days unless separately assessed and remediated through
an authorized, bounded data operation; no production data was accessed here.

Focused correction verification:

- `npx vitest run functions/test/review-retention.spec.ts` — 8 tests passed
  using an in-memory Firestore double, covering review hide/restore, hold
  authorization and replay, review/community retention, cleanup protections,
  audit preservation, and the appeal boundary.
- `npm --prefix functions run build -- --outDir <session-directory>` — passed;
  output was generated outside the repository.
- Focused test TypeScript check, integration-test syntax checks, Rules parity,
  and `git diff --check` — passed.
- The new and existing emulator-backed cases in
  `functions/test/trust-safety-retention.test.mjs`,
  `functions/test/trust-safety-appeals.test.mjs`, and
  `functions/test/trust-safety-reports.test.mjs` were not executed.
  Firestore transaction concurrency, Rules, scheduled cleanup and actual
  emulator/runtime behavior remain unverified and require separate approval
  before emulator execution.

The client-enforced session deadline remains a documented limitation requiring
separate design and authorization. M5.20 remains **NO-GO**; these checks do not
establish release readiness.

## Phase 6 review moderation closure decisions

The owner decisions for compact review appeal export are now resolved:

- **Held outcome after nominal expiry: approved.** When a validated compact
  appeal record has passed its 365-day `retentionAt`, export may include its
  safe decided status, outcome and decision timestamp only if the corresponding
  review case still exists, is correctly linked to this review and author, and
  has `legalHold: true`. The hold does not extend review-content retention or
  permit access to another review. The hold itself and its reason, actor or
  events are never included in the export. Without an active hold, an expired
  compact outcome is omitted; after hold release, normal cleanup can remove it.
- **Decision explanation: approved only when safely classified.** The current
  `decisionReason` is unrestricted staff-entered free text, also returned by
  the member appeal endpoint and rendered to the appeal author. It is not
  separately sanitized or classified and may contain private investigation
  material. Therefore this export continues to return `decisionReason: null`;
  no explanation is exported until a distinct, explicitly safe member-facing
  field and policy exist. Private notes, reporter identity, evidence,
  investigation data and legal-hold details remain excluded.
- **Compact audit retention: 365 days approved.** Existing compact review
  decision/appeal metadata keeps the 365-day security-audit retention measured
  from compact-record creation. Appeal and decision records contain linkage,
  actor/target identifiers, outcome and timestamps, not review text, free-text
  reasons, evidence, reporter identity or staff notes. Only correctly linked
  compact appeal and decision records may be preserved beyond 365 days by an
  authorized active review-specific hold. Compact case-status and hold-event
  summaries are not extended by a hold. Review/case content remains on its
  separate 180-day after-closure schedule.

No migration is performed for legacy review appeals or related records that
already have generic 730-day deadlines. Those records retain their existing
stored deadlines; their inventory and any bounded remediation require a
separately authorized operational plan.

The export checks case linkage before honoring a hold on an expired compact
appeal record. It verifies the deterministic review-case ID, review target,
author, subject, closed-case state, and exact boolean hold status, then returns
only the author's outcome/status and decision timestamp. The export can find
the compact record when the review and original appeal are gone, through a
bounded indexed query. Review status and outcome enums remain strict strings;
appeal decision validation rejects malformed outcomes before opening a
transaction. Existing authorization, independence, transaction and retry
paths remain in place.

Session and operational limitations remain: the fixed 8-hour/30-day
application-session expiry is client-enforced, not a server-enforced deadline.
Immediate per-device token revocation has not been verified; Firebase
refresh-token revocation behavior is not established by these checks. No
production configuration, deployed indexes, App Check enforcement, scheduled
cleanup behavior or production Firestore transaction behavior was verified.
Emulator-backed tests were not run. The historical M5.20 **NO-GO** decision
remains unchanged; this closure does not declare Phase 6 release-ready.

## Final closure verification

The following owner-approved decisions are implemented:

1. **Held compact outcomes:** approved. After nominal 365-day expiry, a
   validated compact appeal outcome is exportable only while the exact
   review-specific case still exists and confirms the review, author, subject
   and active legal hold. Cleanup suspends deletion of that compact record
   under the hold; releasing it makes the expired compact record eligible for
   cleanup, and export omits it. Export reveals no hold metadata and does not
   extend review-text or moderation-case content retention.
2. **Decision explanation:** no free-text `decisionReason` is exported. Though
   the member appeal endpoint displays that staff-entered field to the author,
   it has no separate safe-content classification and could include private
   investigation information. Export continues to return `null` until a
   separately governed safe explanation exists.
3. **Compact audit:** 365 days from compact-record creation is approved.
   Compact review decision/appeal metadata remains minimal and contains no
   review text, free-text reason, evidence, reporter identity or staff notes.
   The separate 180-day after-closure review/case content deadline is
   unchanged. Previously written 730-day deadlines are not migrated and need
   a separately authorized inventory/remediation plan.

Focused verification for this closure:

- `npx --no-install vitest run functions/test/review-retention.spec.ts` —
  **14 passed**. Production appeal decision, export and retention functions
  run against the in-memory Firestore double. Coverage includes malformed
  outcome rejection before a transaction, valid upheld/overturned decisions
  and retries, live and compact linkage, privacy, pagination, expired outcome
  omission without a hold, held export after expiry, cleanup preservation
  during the hold and deletion/export omission after release.
- `npm --prefix functions run build -- --outDir
  /home/codespace/.copilot/session-state/2ccd0122-9d58-46de-9c65-2ee11af54b8f/files/phase6-closure-build`
  — passed; output is outside the repository.
- Focused strict TypeScript check of `functions/test/review-retention.spec.ts`,
  `node --check functions/test/data-export.test.mjs`, and `git diff --check`
  — passed.
- No full test suite, Firebase emulator, production Firebase, deployment,
  release, or Git state-changing operation was used. In-memory tests do not
  verify Firestore transaction contention, Security Rules, deployed indexes,
  App Check configuration, scheduled production cleanup or operational legal
  hold workflows. These runtime/configuration gaps remain unverified and
  require separately approved emulator/operational verification.

The client-enforced session deadline and unverified immediate token-revocation
behavior remain known limitations. No full security verification or release
readiness is claimed. M5.20 remains **NO-GO**.

## Review appeal outcome export correction

Review exports first use the original appeal document when present and
otherwise use deterministic compact history. The compact audit path also
supports export after the review itself has been deleted: it queries records
indexed to the authenticated author, then validates deterministic appeal and
case linkage, outcome, decision timestamp, retention deadline, and active
hold when expired. Missing or expired unheld history produces no outcome;
malformed or mismatched linkage fails safely with a generic error. The query
uses no client-supplied member or decision identifier.

The response retains the existing `moderationAppeal` fields. Before cleanup,
status and outcome come from the original appeal; after cleanup, a valid,
unexpired compact record supplies the decided status, outcome and timestamp.
For all paths `decisionReason` is `null`: free-text reasons, evidence, reporter
details, hold metadata and staff identities are not exported. Review text is
not retained to support an appeal export. A compact outcome past 365 days is
exported only while the exact linked review case has a valid active hold;
release restores normal cleanup and export omission. Records already deleted
before compact-audit creation or lacking a valid review identifier cannot be
reconstructed by this change.

Focused verification:

- `npx vitest run functions/test/review-retention.spec.ts` — 10 tests passed,
  exercising the production export and retention functions using an in-memory
  Firestore double, including before/after cleanup, ownership and malformed
  records, privacy, expiry and pagination.
- `npm --prefix functions run build -- --outDir <session-directory>` and the
  focused TypeScript test check — passed, with build output outside the worktree.
- `node --check functions/test/data-export.test.mjs` and `git diff --check` —
  passed. The added Firestore emulator export/cleanup test was not executed.
  Firestore transaction behavior, Rules and actual runtime behavior remain
  unverified and require separate emulator approval.

The 365-day compact-metadata policy and held-expired export behavior are
approved and implemented. The historical M5.20 **NO-GO** decision is
unchanged.

## Review export validation and linkage hardening

Review export now accepts only exact string review and appeal statuses and
review appeal outcomes, without coercing Firestore values. A decided appeal
must have an `upheld` or `overturned` outcome and a decision timestamp;
pending appeals must not have an outcome. Live appeal records must match the
derived appeal ID, decision ID, review-specific case ID, target type and
review ID, as well as the authenticated review author. A hidden review's
case ID must also match; restored reviews no longer carry that field and use
the deterministic case ID. Existing review ownership, stay participation,
account eligibility, pagination and compact-audit linkage checks remain in
force. Mismatched or malformed appeals fail the page with a generic error.
Only the existing safe appeal fields are exported.

The approved decisions are:

- A review-specific legal hold preserves only valid, linked compact appeal or
  decision metadata past 365 days, not compact case-status or hold-event
  summaries. Export includes an expired outcome only while that exact case
  still has an active hold. Releasing the hold restores cleanup and export
  omission; physical presence alone is not export authorization.
- `getMemberAppeal` returns `decisionReason` to the appeal author. It is
  free-text `reason.trim()` supplied by the deciding staff member, not a
  separately classified or redacted explanation. It may contain investigation
  details; its presence in that member API does not establish that it is safe
  for export. `decisionReason` remains `null` unless a separately governed,
  safe member-visible field is approved. No private reasons, staff notes,
  evidence or reporter identities are exported.

Review-content retention remains 180 days after closure regardless of holds;
compact appeal/decision metadata retains for 365 days and may be held only by a
valid review-specific hold. Legacy 730-day records were not migrated; their
inventory and remediation require separate authorization.

Focused verification:

- `npx --no-install vitest run functions/test/review-retention.spec.ts` —
  10 tests passed. These exercise production export and cleanup functions using
  an in-memory Firestore double, including malformed enum types, live and
  compact linkage, pending/decided appeals, ownership, privacy and pagination.
- `npm --prefix functions run build -- --outDir <session-directory>` and a
  strict focused TypeScript check of `functions/test/review-retention.spec.ts`
  passed; generated build output was outside the worktree.
- `node --check functions/test/data-export.test.mjs` and `git diff --check`
  passed. The emulator-backed export tests were updated but not executed.
  Firestore transactions, Rules, indexes, concurrency and deployed runtime
  behavior require separate emulator approval and remain unverified.

The historical M5.20 **NO-GO** decision remains in force.

## Appeal decision and export integrity correction

The appeal decision callable now rejects every outcome except the exact strings
`upheld`, `overturned`, and `modified` before starting a transaction. Review
appeals still allow only the first two; existing authorization, independence,
restoration and idempotency checks remain unchanged. Rejected malformed input
cannot create decision, notification, restoration or audit writes.

Review export rejects malformed decision identifiers and mismatched history
and current decision IDs. A hidden review must have a current decision ID.
When the original decision exists, export verifies its ID, action, author,
review target and case. If the original has been cleaned up, any retained
compact decision record is similarly checked against the deterministic
review case and decision. The compact appeal record remains independently
linked to its deterministic decision and review IDs and supplies the safe
outcome after the source appeal and review content have been removed. Failures
use a generic error and do not disclose record contents.

The change prevents new malformed outcomes but does not migrate existing data.
Review cleanup now accepts only exact `upheld` or `overturned` outcomes with a
decision timestamp; malformed legacy outcomes are not treated as completed
review decisions. Their existence has not been verified and any remediation
needs separate review. `decisionReason` remains omitted, and the approved
retention and hold rules are described above.

Focused verification:

- `npx --no-install vitest run functions/test/review-retention.spec.ts` —
  13 tests passed using the production functions with an in-memory Firestore
  double. The new cases reject malformed outcomes before transactions, check
  valid decisions and retries, and validate conflicting IDs and original or
  retained decision linkage.
- `npm --prefix functions run build -- --outDir <session-directory>` and the
  focused strict TypeScript test check passed. `node --check
  functions/test/data-export.test.mjs` and `git diff --check` passed.
- No emulator, deployment or production verification was performed. Real
  Firestore transaction, cleanup, Rules, index and concurrency behavior remains
  unverified; emulator execution requires separate approval. M5.20 remains
  **NO-GO**.

## Retention lifecycle correction — final focused verification

Review content and content-bearing evidence are deleted at 180 days after case
closure even when a review-specific legal hold is active. The worker preserves
only the minimum linked metadata needed for pending appeal processing and safe
audit history. Compact appeal/decision metadata has a separate 365-day
deadline; only a valid, authorized, active hold on the exact linked review case
can preserve eligible compact outcomes beyond that deadline. Releasing the
hold returns expired metadata to cleanup eligibility. A hold does not extend
content retention or preserve unrelated records.

An author can export a safe, linked compact appeal outcome after the review and
original appeal have been deleted. Export validates the authenticated author
and retained review/case/appeal/decision linkage, omits missing or expired
metadata unless the exact case has an active hold, and excludes hold fields,
reporter identity, staff notes, evidence and unclassified text. `decisionReason`
remains omitted. Legacy 730-day records were not migrated; inventory and
remediation remain a separately authorized task.

Focused verification for this correction:

- `npx --no-install vitest run functions/test/review-retention.spec.ts` —
  **16 tests passed**. The tests call production cleanup/export/appeal
  functions with the in-memory Firestore double and cover held content expiry,
  isolated compact appeal/decision retention and release, ordinary expiry of
  case-status audit summaries during an active hold, author export after source
  deletion, malformed or mismatched linkage, privacy, pending appeal state,
  failed post-retention overturn without writes, and valid upheld outcome
  retention.
- `npm --prefix functions run build -- --outDir /tmp/openstay-phase6-retention-continuation`
  — **passed**; generated output is outside the worktree.
- The initial focused TypeScript invocation without `--ignoreConfig` failed
  with TS5112 because explicit source files cause this TypeScript version to
  skip `tsconfig.json`. Rerunning with
  `npx --no-install tsc --ignoreConfig --noEmit --strict --target ES2022 --module NodeNext --moduleResolution NodeNext --esModuleInterop --skipLibCheck --types node functions/test/review-retention.spec.ts`
  — **passed**.
- `node --check functions/test/data-export.test.mjs`,
  `node --check functions/test/trust-safety-retention.test.mjs`,
  Firestore index JSON parsing, and `git diff --check` — **passed**.

The in-memory double exercises production paths but does not establish real
Firestore transaction atomicity, contention behavior, index availability,
Rules behavior, or scheduled-worker behavior under concurrent execution.
Emulator-backed tests and runtime/production operations were not run. Existing
support/community and account-deletion retention policies were not changed;
their runtime behavior was not revalidated here. Session expiry remains
client-enforced and immediate token revocation remains unverified. M5.20
remains **NO-GO**.

## Final independent review — current worktree verification

The final review found and corrected three implementation/verification issues:

- The legal-hold setter now rejects malformed stored hold values and rejects
  replaying an already-current state under a different idempotency key. A
  community-case test fixture now seeds the required exact boolean hold state.
- A closed review case now also stamps a linked published review with its
  180-day deadline. Cleanup deletes its private review, anonymous public
  projection and rating aggregate entry transactionally, even during an active
  hold; repeated cleanup does not decrement the aggregate again.
- Compact export now rejects cases with missing or malformed hold state,
  selects only the latest unambiguous linked appeal outcome, and does not fall
  back to older outcomes when the latest is expired or malformed. The
  review-specific audit lookup has its required composite index.

Final focused checks, run after the last source/test changes:

- `npx --no-install vitest run functions/test/review-retention.spec.ts` —
  **18 passed**. This includes production-path tests for valid/malformed hold
  states, idempotent hold operations, deletion of published case-linked review
  content under an active hold, one-time projection/stat removal, latest
  compact outcome selection, malformed outcomes and no fallback to older
  histories, in addition to the prior retention/export cases.
- `npm --prefix functions run build -- --outDir /tmp/openstay-phase6-functions-build`
  — **passed**; build output is outside the repository.
- Focused strict TypeScript check of `functions/test/review-retention.spec.ts`
  — **passed** using `--ignoreConfig` and explicit NodeNext/strict options.
- `node --check` passed for `functions/test/data-export.test.mjs` and
  `functions/test/trust-safety-retention.test.mjs`; Firestore index JSON
  parsing and `git diff --check` also **passed**.

Initial verification attempts exposed a stale community-case test fixture, a
TypeScript inference/narrowing failure in compact export and case closure, and
an unsupported TypeScript CLI invocation without `--ignoreConfig`. Each was
corrected; the final reruns above passed. The emulator-backed `.mjs` integration
tests were not executed. These checks do not prove Firestore transaction
atomicity/concurrency, Rules, deployed index availability, scheduled cleanup,
App Check, production/session behavior, or legacy-data state. Existing records
with generic 730-day deadlines were not migrated or inventoried; a bounded,
authorized inventory/remediation plan remains required. The current code
applies the 180-day deadline to newly closed review cases, but it does not
rewrite legacy deadlines, so any old deadline can continue to defer cleanup.
The likely legacy scope is closed `stayReview` cases whose case `retentionAt`
was set under the generic 365/730-day rule, plus records linked by that exact
case ID: reports, review content, moderation actions and operations, appeals
and appeal operations, case audit logs, legal-hold operations, and hold-event
documents. The previous close path did not consistently assign deadlines to
published reviews or pending appeals; those linked records also need
inventorying for missing or inconsistent deadlines. Actual record counts and
values are unknown because no production data was accessed.

A safe remediation requires a dry-run inventory restricted to deterministic
review-case IDs, `targetType == stayReview`, closed cases with a valid
`closedAt`, and exact target/author/review linkage. Compare each case and
linked record's stored deadline with the legacy resolution-based deadline
(`closedAt + 730 days` for substantiated cases or `closedAt + 365 days`
otherwise); separately flag missing, conflicting, malformed, open, or
otherwise unverifiable links for manual review rather than rewriting them.
For verified cases, an authorized, bounded, per-case migration should set content-bearing
records to `closedAt + 180 days` and allow the production cleanup worker to
delete overdue content (without a hold exception). Compact appeal/decision
metadata should instead use 365 days from its valid compact-record creation;
only a strictly valid active hold on the exact review case may extend that
metadata. Case-status and hold-event summaries receive ordinary 365-day
cleanup. The run must be retry-safe, preserve audit history, avoid support and
community records, and verify dry-run counts, per-case linkage, post-run
deadlines, worker deletion results, and hold/release behavior. Risks include
partial case updates, stale or conflicting linkage, pending appeals, and
incorrectly extending content retention; malformed cases must be excluded for
manual resolution. No such inventory, migration or deletion occurred here.

No emulator or production operation, deployment, migration, commit or push
occurred.

Review-content retention remains 180 days after case closure, regardless of
hold. Only correctly linked compact appeal/decision metadata may be preserved
beyond its separate 365-day deadline by an exact active review-specific hold;
case-status and hold-event summaries receive ordinary cleanup. Eligible authors
can export a validated safe appeal outcome after source review and appeal
documents are deleted, while reporter data, private notes, evidence, hold
details, free text and `decisionReason` remain excluded. Local implementation
is complete for continued development, not release-ready. M5.20 remains
**NO-GO**.

## Consolidated M5.1–M5.6 and Phase 6 issue register — 2026-12-07

This is a current-worktree assessment, not a rewrite of any historical
milestone or release decision. M5.20's historical **NO-GO** is unchanged.
Only repository source and isolated local emulators were used; no production
project, production data, deployed index state, or operator console was
accessed.

### M5.1–M5.6 milestone closure matrix

| Milestone | Historical scope and current implementation | Verification, findings, and status |
|---|---|---|
| M5.1 — Stay completion/reviews | No standalone M5.1 implementation/review report found in tracked docs or available local history. Scope is limited to README and the M5.1 section of [listings and hosting requests architecture](./listings-and-hosting-requests-architecture.md): UTC checkout, mutual confirmation, fixed seven-day response window, terminal dispute/expiry state, participant-only reviews, idempotency, anonymous rating-only projection, aggregates. Current code: `functions/src/hosting/stay-completion.ts`, hosting request projection, Rules, and tests. | Auth/Firestore Functions emulator suite passed expiry, races, retries, eligibility, projection, ratings, and aggregate cases. The stale test fixture was fixed to create a valid future request, then seed its request/reservation/schedule consistently as historical. Implementation **Completed and verified** locally; original approval provenance remains **Requires owner decision**. |
| M5.2 — Trust foundations/blocking | No standalone M5.2 implementation/review report found. Scope is limited to README and M5.2 section in [listings and hosting requests architecture](./listings-and-hosting-requests-architecture.md): private/provider-neutral verification/report schemas, owner-only data, blocking, future-interaction prevention, preservation of existing history. Current code: `functions/src/trust/blocking.ts`, `functions/src/trust/models.ts`, hosting callables, Rules, tests. | Functions/Auth/Firestore and Rules suites passed block authorization, interaction, history, and direct-access checks. No provider or document policy was inferred. Implementation **Completed and verified** locally; original approval provenance remains **Requires owner decision**. |
| M5.3 — Moderation/community safety | Scope is evidenced by [M5.3 trust and safety architecture](./m5.3-trust-safety-architecture.md): private reports, five accepted non-duplicate reports/member/rolling 24 hours, active/unrestricted staff, conflicts, restrictions, audit, independent appeals, no automatic hiding/restriction on report. Current code: `functions/src/trust-safety/`, Rules, indexes, staff/report UI. | Functions/Auth/Firestore and Rules suites passed. No actionable defect found in exercised M5.3 behavior. Deployed Rules/index state and operational staffing remain unverified. Local implementation **Completed and verified**; deployment **Requires authorized operator action**. |
| M5.4 — Community implementation | Scope is evidenced by [M5.4C requirements](./m5.4c-community-v2-product-requirements.md), [decision register](./m5.4c-community-v2-decision-register.md), and [roadmap](./m5.4c-community-v2-roadmap.md). D15 separately approved six post mutations and three first-publishes/member/rolling 24 hours, with a 2 KiB UTF-8 body limit. Text-only publishing, screening, private reporting, and no report-triggered removal remain policy. Current code: `functions/src/community/posts.ts`, trust-safety moderation, Rules, indexes. | Functions/Auth/Firestore, Rules, and public-text screening suites passed. Heuristic screening is not exhaustive; no media uploads or external notifications were introduced. Implementation **Completed and verified**; screening and deletion/retention policy risks remain. |
| M5.5 — Social graph/interactions | Consolidated scope/decisions are recorded in the M5.4C requirements/register: chronological feeds; private 50-follow cap enforced transactionally; reactions; flat text comments up to 2 KiB UTF-8; block-aware reads/actions; private reports; generic default-off in-app notifications; no external delivery or invented interaction quota. Current code: `functions/src/community/engagement.ts` and related Angular features. | Functions/Auth/Firestore and Rules suites passed interaction, access, block, visibility, notification, retry, and retention cases. No actionable M5.5 defect found. Implementation **Completed and verified** locally; manual accessibility/cost review remains. |
| M5.6 — Release readiness | Exact scope/findings are in [M5.6 release readiness](./m5.6-release-readiness.md): auth, abuse controls, Rules/Storage, App Check, SSR/hosting, privacy, operations, accessibility. Explicit SSR hosts, App Check outside emulators, comment eligibility/block checks, and legal-hold-safe edits remain. A later user-requested change added pushes to `main`; the current uncommitted remediation blocks the live deployment job pending separate authorization. | Prior local Angular, Functions, Rules, Storage, config, and emulator suites passed. The GitHub environment currently has no listed protection rules or deployment-branch policy; see M56-02 and the remediation record below. App Check provider issuance, Firebase configuration, deployed indexes, operations, and accessibility remain unverified. Historical M5.6/M5.20 **NO-GO** is not reversed. |

### Detailed issue register

Each entry records the historical requirement, current location, defect or
outstanding issue, severity, remediation/evidence, residual risk, and one of
the required statuses.

| ID / milestone | Requirement and current implementation location | Finding / severity | Fix and evidence | Remaining risk / status |
|---|---|---|---|---|
| M51-01 / M5.1 | Mutual completion, UTC eligibility, fixed deadline, eligible/idempotent reviews; `functions/src/hosting/stay-completion.ts` and M5.1 architecture section. | No separate historical implementation/review report; **Medium evidence gap**. | Did not reconstruct missing approval. Canonical Functions/Auth/Firestore tests passed stay/review behavior. | Owner may need to supply/confirm original approval provenance. **Requires owner decision**; current implementation **Completed and verified** locally. |
| M51-02 / M5.1 | Runtime tests must remain valid as dates advance; `functions/test/stay-completion.test.mjs`. | Hard-coded past dates failed current request creation; test-only **Low verification defect**. | Fixture now creates a valid upcoming request, then consistently updates request, reservation tuple, and confirmed schedule to historical dates. Stay/lifecycle emulator tests passed. | No remaining test fixture risk identified. **Completed and verified**. |
| M52-01 / M5.2 | Blocking/private trust foundations; `functions/src/trust/blocking.ts`, `functions/src/trust/models.ts`, M5.2 architecture section. | No separate historical implementation/review report; **Medium evidence gap**. | Did not invent provider/document policies. Functions/Auth/Firestore and Rules suites passed documented block/privacy paths. | Owner may need to supply/confirm original approval provenance. **Requires owner decision**; current implementation **Completed and verified** locally. |
| M53-01 / M5.3 | Five-report rolling cap, private reports, staff/conflict checks, independent appeals, graduated restrictions; `functions/src/trust-safety/`. | No actionable implementation defect found; deployed/operational state is **High release risk**. | Canonical Functions/Auth/Firestore and Rules emulator suites passed relevant tests. | Deployed Rules/index state, active staffing, production enforcement unverified. Local implementation **Completed and verified**; deployment **Requires authorized operator action**. |
| M54-01 / M5.4 | Text-only Community, screening as heuristic, private reporting, no automatic removal; `functions/src/community/posts.ts`, screening, Rules. | Heuristics can miss private contact/location information; **High privacy residual**. | Functions/Auth/Firestore, Rules, and screening tests passed clear/uncertain/ordinary text cases. No media or external delivery added. | Screening is not perfect; content retention/account-deletion policy remains open. **Requires owner decision** for privacy policy. |
| M55-01 / M5.5 | Transactional 50-follow cap, interactions, block checks, generic preference-gated default-off notifications; `functions/src/community/engagement.ts`. | No actionable tested defect; accessibility/cost review remains **High readiness risk**. | Functions/Auth/Firestore and Rules suites passed. Existing limits retained; no external notifications added. | Manual accessibility and production abuse/cost monitoring not done. Implementation **Completed and verified** locally; readiness remains open. |
| M56-01 / M5.6 | Preserve/readiness-test deployment policy, SSR host validation, App Check, Community privacy; M5.6 report, workflow, `src/server.ts`, `src/app/app-check-config.ts`, `functions/src/app-check.ts`. | Local code cannot establish external controls; **High release blocker**. | Angular/config/Functions builds/tests passed. Repaired the App Check test harness: removed Angular-runner-incompatible relative mocks; the full Angular suite then passed. No production config/secret read. | Provider/domain setup, GitHub environment, deployed SSR/Rules/index state need authorized verification. Source **Completed and verified**; external controls **Require authorized operator action**. |
| M56-02 / M5.6 | Original readiness report required manual deployment gating; the committed workflow also triggers on pushes to `main` and targets `open-stay` live Hosting. | **Critical release-control risk**: a read-only GitHub environment query returned no protection rules and no deployment-branch policy; main branch protection could not be read (HTTP 403). The committed workflow may therefore reach live deployment without environment approval. | Current uncommitted remediation source-blocks the deployment job and the `npm run deploy` shortcut; focused policy tests exercise both. These local changes are not active remotely. | Owner/operator must independently configure and verify the actual environment, branch protection, credentials and deployment permissions before any separately authorized release. **Requires owner/operator action**. |
| P6-01 / Phase 6 | 30-day one-per-decision appeal; 180-day content retention regardless of hold; 365-day compact metadata; private owner-scoped export. Code: `functions/src/trust-safety/{review-moderation,appeals,reports,retention}.ts`, `functions/src/account/data-export.ts`. | Emulator verification found restore-notification transaction read-after-write ordering and inconsistent appeal retry output; **Medium reliability/data-integrity defects**. Export test also assumed compact history appeared on the first page. | Moved transaction reads before writes; persisted/returned `replacementRestrictionId`; kept strict case linkage; updated export test to follow cursors. Retention Vitest, Functions/Auth/Firestore retention/export passed. | Production cleanup/scheduler/index behavior and legacy record state unknown. Local implementation **Completed and verified**. |
| P6-02 / Phase 6 | Bounded read-only inventory of legacy 365/730-day review records; `functions/scripts/inventory-legacy-review-retention.mjs`. | Actual legacy record counts/deadlines unknown; **High privacy/retention risk**. | Tool is loopback `demo-openstay` only, 25/page, max 20 pages/500 cases, max 50 linked docs/query, counts only. Emulator tests passed; run scanned zero isolated emulator cases. No production access/mutation. | This tool explicitly refuses non-demo projects and non-loopback hosts; it cannot inventory real data. A separately reviewed, explicitly authorized production-capable read-only process would first be needed. Emulator tool **verified**; real inventory **blocked** pending authorization and tooling. |
| P6-03 / Phase 6 | Owner-scoped request/listing/unread aggregates, empty/large datasets, no first-page undercount; `functions/src/hosting/dashboard-summary.ts` and Angular dashboard. | Previous large-dataset evidence relied on a query double; **Medium verification gap**. | Added emulator test for empty data and 250 traveler requests, 250 host requests, 250 listings, 250 conversations. Exact counts passed; required composites were found in `firebase/firestore.indexes.json`. | Emulator cannot prove remote index deployment or production scale/cost. Local behavior **Completed and verified**; deployed indexes **Require authorized operator action**. |
| P6-04 / Phase 6 | Fixed 8-hour shared-device/30-day opt-in session policy; M5.20 session assessment and `src/app/core/auth/`, `functions/src/auth/sessions.ts`, `firestore.rules`. | Implemented and adversarially audited server-enforced per-device session lifecycle (`sid`-bound custom tokens, `userSessions`, `userSecurityState`, `assertValidSession` across 22 callable modules, `validSession`/`validSessionRecord` in both Rules copies, rate limiting, and `purgeExpiredSessionRecords` cleanup). Confirmed and fixed unauthenticated `attemptId` replay, revoked-attempt replay, and transactional suspension race. | Production cutover requires owner approval for forced reauthentication of legacy native tokens, plus operator setup of `OPENSTAY_FIREBASE_WEB_API_KEY` and `iam.serviceAccounts.signBlob`. **Implemented and verified locally; cutover requires owner approval**. |
| P6-05 / Phase 6 | Development/production separation, App Check, no debug-token/secret leakage; config generator, app initializer, Functions App Check, Rules/indexes. | Production project/provider/domain/deployed state not verified; **High release blocker**. | `npm run test:config` passed (5 tests); source builds and emulator tests passed. No production config or secret was read. | Operator must verify actual config, provider, domains, secrets, Rules, indexes, and enforcement. Local source **Completed and verified**; live configuration **Requires authorized operator action**. |
| P6-06 / Phase 6 | Provider-neutral host verification readiness; `functions/src/trust/models.ts` and host consent modules. | No provider/document workflow is approved; no public verification claim should be made; **High product/legal gate**. | Kept provider-neutral types and existing consent only; host profile/consent tests passed; no documents/provider callbacks added. Before integration, owner-approved decisions must define provider/data processors, consent/version/withdrawal, minimum data, access/storage controls, callback authentication/idempotency, lifecycle transitions, independent appeals, audit, exports/deletion, and retention. | Provider, consent, legal basis, lifecycle, appeals, and retention require decisions. **Requires owner decision**. |
| P6-07 / Phase 6 | Backup/restore, RPO/RTO, incident/monitoring, scheduled failure handling, deletion recovery, rollback; M5.20 operational assessment and account/retention handlers. Preserve the 30-day account-deletion grace period and retry safety. | No production exercise/ownership evidence; Community deletion/retention policy unresolved; **Critical release blocker**. | Local account lifecycle and retention emulator tests passed, including retries. No production operation was attempted. | Owner/legal decisions and authorized operational evidence required. **Requires owner decision** and **Requires authorized operator action**. |
| P6-08 / Phase 6 | Keyboard, screen reader, focus, forms, errors, dialogs, contrast, responsive/Android/desktop; Angular templates/styles. | No automated accessibility result or manual device check; **High readiness gap**. | Angular suite passed (49 files/292 tests), as did production build. No accessibility-compliance claim. | Human/device verification remains. **Requires authorized operator action** (manual review). |
| P6-09 / Phase 6 | Emulator-backed authorization, Rules, lifecycle, export, retention, retries, and index review; test suites, Rules, indexes. | Local emulator is not production/deployed/scheduler evidence; **High residual verification gap**. | Canonical and add-on emulator suites passed; indexes parsed, dashboard composites checked, Rules copies byte-identical. | Remote index availability, deployed Rules/Auth/App Check and scheduler delivery remain unverified. Local suites **Completed and verified**; remote behavior **Requires authorized operator action**. |
| P6-10 / Phase 6 | Accurate unread aggregation, including malformed persisted records; `functions/src/hosting/dashboard-summary.ts`. | Firestore sum aggregates do not establish that every conversation has a valid numeric unread value; checking the sum and total conversation count does not prove each contribution is valid. **Medium data-quality/verification gap**. | Current emulator test covers 250 valid conversation records and the empty case, not mixed valid/missing/non-numeric values. | Add a focused malformed-data emulator test and decide a bounded, privacy-safe integrity strategy before claiming malformed-record accuracy. **Unverified**. |

#### Legacy-retention remediation and rollback proposal

The likely legacy scope is closed `stayReview` moderation cases with old
resolution-based 365/730-day deadlines and records linked by that exact case:
reports, review content, moderation actions/operations, appeals/operations,
case audit records, legal-hold operations/events, notes, and appeal events.
This list is a proposed inventory scope, not a claim that those records exist.

First run a dry inventory for deterministic, closed cases with valid target,
author, subject, and request linkage. Quarantine malformed, conflicting, open,
or over-limit cases for manual review. For verified cases only, propose
content-bearing deadlines at `closedAt + 180 days` and compact metadata at
`createdAt + 365 days`; only a valid hold on the exact review case may preserve
compact metadata. Exclude Community and Support records. No migration,
backfill, cleanup, or production deletion occurred.

Before any separately authorized deadline write, preserve the exact previous
deadlines in a short-lived access-restricted change manifest under an approved
retention period. Before cleanup consumes the new deadline, restore previous
deadline values from that manifest if validation fails. If cleanup already
deleted content, do not silently restore or republish it: pause further cleanup
and require a separately authorized recovery/privacy decision. This is a
proposal only; no rollback was executed.

#### Manual accessibility/device checklist

Use approved non-production accounts:

- **Android:** sign-in, email verification, sign-out, and hosting journeys at
  narrow/wide viewports and increased text size; check TalkBack names, errors,
  dialogs, and focus after navigation.
- **Desktop:** supported browsers, responsive breakpoints, 200% zoom, contrast,
  visible focus, clipped content, and horizontal overflow.
- **Keyboard only:** logical order through all controls, menus, dialogs, tabs,
  pagination, and forms; visible/restored focus and no keyboard traps.
- **Screen readers:** landmarks/headings, field labels/required state, error
  announcements, loading/success updates, dialog names, and notification
  counts with NVDA/VoiceOver or TalkBack.
- **Auth/forms:** invalid/empty fields, network failures, recovery, remember
  device unchecked by default, and private cache clearing on sign-out/UID
  transition.

### Final execution evidence

All commands below are local; none establish deployed or production behavior.

| Command/check | Result |
|---|---|
| `npm run typecheck` | Passed. |
| `npm test -- --watch=false` | Passed: 49 files, 292 tests. |
| `npm run build` | Passed: Angular browser and server bundles. |
| `npm run test:config` | Passed: 5 tests. |
| `npm --prefix functions run build` | Passed. |
| `npx --no-install vitest run functions/test/review-retention.spec.ts functions/test/member-profile.spec.ts functions/test/dashboard-summary.spec.ts` | Passed: 3 files, 48 tests. |
| `npm run test:hosting` | Passed: 185 Functions/Auth/Firestore emulator tests. |
| `npm run test:rules` | Passed: 185 Firestore Rules emulator tests. |
| `npm run test:storage` | Passed: 1 Storage Rules emulator test. |
| `npm run test:migration` | Passed: 30 profile migration/inventory emulator tests. |
| `npm --prefix functions run build -- --outDir /tmp/openstay-phase6-build-parity` followed by `diff -qr functions/lib /tmp/openstay-phase6-build-parity` | Passed; checked-in generated Functions output matches a clean build. Temporary output removed. |
| Add-on Auth/Firestore emulator run: data export, host profile, UTC date policy, public-text screening, dashboard aggregates, and retention inventory tests | Passed: 21 tests. |
| `node --test --test-concurrency=1 functions/test/support-case-management.spec.mjs` | Passed: 32 unit tests; test-double evidence is not treated as Firestore transaction proof. |
| Isolated `support-firestore-runtime.test.mjs` emulator run | Passed: 3 tests. |
| Isolated `support-contention-runtime.test.mjs` emulator run | Passed: 2 tests. |
| Auth/Firestore/Functions emulator run of `support-client-runtime.test.mjs` | Passed: 2 client/callable integration tests. |
| Dashboard emulator test | Passed: empty datasets and 250 rows in each request role, listings, and conversation aggregation. |
| Bounded `inventory:review-retention` command on `demo-openstay` | Passed read-only; scanned 0 emulator cases. No production inventory was run. |
| Static dashboard-index check, index JSON parse, and `cmp -s firestore.rules firebase/firestore.rules` | Passed; required dashboard composites present among 71 indexes and Rules copies byte-identical. |

An initial all-files emulator sweep was not a valid single-process suite:
some support-runtime cases require the Functions emulator or an empty isolated
audit collection, and stay fixtures used hard-coded dates that had become
invalid. These harness issues were corrected or rerun with the required
isolated emulator configuration; the canonical and targeted reruns above
passed. The initial App Check spec also used unsupported relative mocks; its
harness was corrected before the complete Angular rerun. No production
transaction, App Check issuance, scheduled trigger delivery, deployed index,
accessibility device, or operational exercise is claimed.

## Continuation from committed audit — 2026-12-07

The prior audit and its fixes are committed at `b9f9700`; this continuation
started at `a4e00300f223faa7ea3e0485db00ceb9a140c643` on `main` with no
staged, unstaged, or untracked files. It does not alter historical reports or
the M5.20 decision. The standalone M5.1 and M5.2 implementation/review
reports are absent from the tracked tree and searched local Git history;
their architecture sections and implementation exist. Missing reports are
an evidence gap, not evidence that the features are absent.

The following matrix breaks down the milestone requirements against current
code and distinguishes local tests from release verification. Status terms:
**verified** means the cited local behavior was exercised; **partially
verified** means evidence covers only part of the requirement or a prior
local run; **unverified** means no adequate runtime evidence here;
**deferred** means a decision or capability has not been approved; **blocked**
means an external authorization or control is necessary.

| Requirement and original evidence | Current implementation | Focused evidence | Gap and status |
|---|---|---|---|
| M5.1: UTC checkout, independent confirmations, seven-day fixed expiry, dispute/cancellation races; [architecture](./listings-and-hosting-requests-architecture.md#m51-stay-completion-and-reviews) | `functions/src/hosting/stay-completion.ts` | Current `stay-completion.test.mjs`: 17 tests, including concurrency and scheduled-handler idempotency. | Local behavior **verified**; actual scheduler delivery **unverified**. |
| M5.1: participant-only, one review per author/stay, anonymous projection and aggregates | `functions/src/hosting/stay-completion.ts`, `firebase/firestore.rules` | Current stay-completion and selected Rules tests cover duplicate races, invalid/nonparticipant submissions and private/public projections; retention/report tests exercise moderation. | Local paths **verified**; approval provenance **partially verified** because standalone reports are missing. |
| M5.2: private provider-neutral verification and blocking without destroying accepted-stay history; [architecture](./listings-and-hosting-requests-architecture.md#m52-trust-verification-foundations-and-blocking) | `functions/src/trust/models.ts`, `functions/src/trust/blocking.ts` and hosting callables | Current trust-foundations tests and stay-completion block test; prior Rules suite. | Blocking **verified** locally; original standalone reports absent. Actual provider verification **deferred**, not missing evidence of an approved implementation. |
| M5.3: private reports, five per rolling day, active independent staff, restrictions, audit and appeals; [architecture](./m5.3-trust-safety-architecture.md) | `functions/src/trust-safety/`, Rules | Current report and appeal emulator tests include concurrent cap, no automatic hide, conflict and independent review; selected Rules tests pass. | Local tested paths **verified**; operational staffing and deployed enforcement **blocked** pending authorized review. |
| M5.4: opt-in profiles and text-only community posting, consent, screening, no report-triggered removal; [requirements](./m5.4c-community-v2-product-requirements.md) and [decisions](./m5.4c-community-v2-decision-register.md) | `functions/src/community/posts.ts`, trust-safety and Rules | Current community-post, report and trust-foundation emulator tests; earlier Rules and screening tests. | Local tested paths **verified**; heuristic screening is not exhaustive and deletion/privacy policy is **deferred**. |
| M5.5: eligible authenticated chronological Following/Discover feeds with opt-in discovery and blocks | `functions/src/community/engagement.ts` | Current community-engagement emulator tests cover consent, drafts, blocks and 50-author pagination. | Tested paths **verified**; ranking and follower-only audiences were not approved. |
| M5.5: private follow graph, 50 outgoing limit, duplicate/concurrent safety | `functions/src/community/engagement.ts` | Current engagement tests cover privacy, opt-in, duplicate retries and concurrent attempts at the limit. | Tested behavior **verified**; real-world cost/abuse review **unverified**. |
| M5.5: one Like, flat screened comments up to 2 KiB, private reporting and no report-triggered removal | `functions/src/community/engagement.ts`, trust-safety reports | Current engagement tests cover concurrent likes, comments, byte boundary, pagination and the shared five-report cap; report tests cover no automatic hiding. | Exercised cases **verified**; screeners remain heuristics. |
| M5.5: generic in-app engagement notifications off by default; no external delivery or invented quota | `functions/src/community/engagement.ts`, notification preferences | Current engagement tests cover default-off preferences, duplicate notification avoidance and self-interactions. | Tested paths **verified**; external delivery remains **deferred**. Local Git history records implementation at `8b712ee` and documented scope at `145175d`. |
| M5.6: authentication, abuse, Rules/Storage, App Check and configuration; [release readiness](./m5.6-release-readiness.md) | Rules, `functions/src/app-check.ts`, `src/app/app-check-config.ts`, config generator | Current focused session/App Check tests, config tests and selected Firestore Rules tests; previous full Rules/Storage results above. | Source and selected emulator paths **partially verified**; provider issuance, deployed Rules and configuration **blocked** on authorized operator review. |
| M5.6: SSR/hosting, protected deployment, privacy/legal, operations and accessibility | `src/server-hosts.ts`, `.github/workflows/deploy.yml`, moderation and account lifecycle | Prior SSR/config tests; current config test proves only workflow source shape. | Manual-only trigger was later changed by user request (M56-02); live environment controls, privacy/operations exercises and human accessibility **unverified/blocked**. Historical M5.6 and M5.20 NO-GO remain intact. |

### Verification failure diagnosis and current focused execution

The preserved prior checkpoint records that a direct inventory invocation
without a running emulator failed closed, but does not preserve the exact
earlier command or stderr. The current script requires both
`--project-id demo-openstay` and a loopback `FIRESTORE_EMULATOR_HOST`;
removing that variable and supplying the project currently prints
`A loopback FIRESTORE_EMULATOR_HOST is required.` and exits 1 before
initializing Firestore. This confirms the guard, not the precise cause of
every earlier failure. The inventory succeeds inside an explicitly started
local emulator; it cannot safely be repurposed for live data.

The previous all-files Auth/Firestore sweep mixed tests requiring a Functions
emulator or an empty isolated audit collection with tests sharing state; stale
stay dates were another documented failure. The earlier focused
retention/export run first reported 24 passes and 5 failures, including
transaction read-after-write ordering and inconsistent appeal retry output.
After those were fixed, it reported 28 passes and one failure because the
export test expected compact history on the first page; the committed fix
follows the cursor. Subsequent isolated reruns passed, as recorded above.
These failures do not imply that the original combined command passed.
This continuation ran the relevant tests with isolated emulators and explicit
files instead:

| Command/check | Current result |
|---|---|
| `npm --prefix functions run build` | Passed; tracked generated output unchanged. |
| `npx --no-install vitest run functions/test/review-retention.spec.ts` | 18 passed; unit doubles are not Firestore transaction evidence. |
| `npx --no-install firebase emulators:exec --only auth,firestore --project demo-openstay 'npm --prefix functions run inventory:review-retention -- --project-id demo-openstay && node --test --test-concurrency=1 functions/scripts/inventory-legacy-review-retention.test.mjs functions/test/data-export.test.mjs functions/test/trust-safety-retention.test.mjs functions/test/trust-safety-appeals.test.mjs functions/test/trust-safety-reports.test.mjs && node --test --test-concurrency=1 --test-name-pattern="stay review records\|trust and safety records\|support, audit, legal-hold" firebase/firestore.rules.test.mjs'` | Inventory succeeded; 31 focused inventory/export/retention/appeal/report tests and 3 selected Rules tests passed. The inventory test creates and removes synthetic local fixtures; the inventory command itself performs only reads. |
| `npx --no-install firebase emulators:exec --only auth,firestore --project demo-openstay 'node --test --test-concurrency=1 functions/test/stay-completion.test.mjs functions/test/community-engagement.test.mjs functions/test/dashboard-summary.test.mjs'` | 32 passed, including 250 valid records per dashboard category and empty data. |
| `npx --no-install firebase emulators:exec --only auth,firestore --project demo-openstay 'node --test --test-concurrency=1 functions/test/trust-foundations.test.mjs functions/test/community-posts.test.mjs'` | 18 passed. |
| `npm test -- --watch=false --include=src/app/core/auth/auth-session-policy.spec.ts --include=src/app/core/auth/auth.service.spec.ts --include=src/app/app-check-config.spec.ts --include=src/app/features/dashboard/dashboard-page.component.spec.ts` | 4 files, 26 tests passed. |
| `npm run test:config` | 6 passed, including the current main-push deployment policy. |
| Rules parity and index JSON | `cmp -s firestore.rules firebase/firestore.rules` passed; index JSON parsed with 71 composite definitions. This does not establish query/index compatibility in a deployed project. |

No full suite was rerun in this continuation. Previous full-suite results
above are historical local evidence, not newly executed checks. No deployed
index, live App Check provider, real scheduler delivery, production access,
migration, deployment, or human accessibility exercise was performed.

#### Actual read-only inventory output

On a fresh, empty local `demo-openstay` emulator, the command returned the
following JSON (the same keys and values as the output, compacted for
readability):

```json
{
  "schemaVersion": 1,
  "projectId": "demo-openstay",
  "mode": "read-only-emulator",
  "bounds": {"pageSize": 25, "maxPages": 20, "maxCases": 500},
  "status": "complete",
  "paginationComplete": true,
  "summary": {"scannedCases": 0, "closedReviewCases": 0, "malformedCaseLinks": 0, "legacyExtendedCaseDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedCaseDeadlines": 0, "otherCaseDeadlineMismatches": 0, "activeReviewHolds": 0, "malformedReviewHolds": 0, "casesWithOverLimitLinks": 0},
  "linkedRecords": {
    "reports": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "moderationActions": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "moderationOperations": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "reviewModerationOperations": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "appeals": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "appealOperations": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "legalHoldOperations": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "auditLogs": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0},
    "stayReviews": {"documents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0}
  },
  "compactHistory": {"documents": 0, "missingOrMalformedDeadlines": 0, "mismatchedDeadlines": 0, "expiredUnderActiveHold": 0, "overLimitCases": 0},
  "childRecords": {"notes": 0, "legalHoldEvents": 0, "appealEvents": 0, "legacyExtendedDeadlines": 0, "knownLegacy365Or730DayDeadlines": 0, "missingOrMalformedDeadlines": 0, "otherMismatches": 0, "overLimitCases": 0}
}
```

Zero counts describe only the fresh emulator. The scan is bounded to 500
review cases and 50 linked documents per query; over-limit or malformed
records require separate review. It does not inspect unrelated orphan records
or establish anything about production data. The synthetic fixture test
independently exercises legacy deadlines and verifies that the inventory
does not change documents.

## Release-blocker remediation from the current worktree

The starting worktree contained the uncommitted continuation of this report;
it was preserved. No production Firebase data or configuration was accessed,
and no deployment, migration, commit, push, fetch, merge, or branch change was
performed. The historical M5.20 **NO-GO** remains unchanged.

| Severity / item | Current disposition | Evidence and remaining action |
|---|---|---|
| **Critical — server session boundary** | **Unresolved defect.** No server-enforced 8-hour/30-day per-session implementation was introduced. | The client enforces fixed deadlines in `src/app/core/auth/auth-session-policy.ts`; independently authenticated callable handlers and direct Firestore Rules grants do not enforce that mode/deadline. Adding only a callable guard would leave direct reads/writes available and would falsely imply closure. A still-valid stolen Firebase credential can bypass the client timer. |
| **Critical — live deployment control** | Local source block **fixed and verified locally**; GitHub configuration **requires owner/operator action**. | `.github/workflows/deploy.yml` still runs verification on main pushes/manual dispatch, but the live job is unconditionally disabled. `npm run deploy` now fails explicitly. The read-only GitHub environment summary returned no protection rules or deployment-branch policy; main branch protection read returned HTTP 403. Local, uncommitted blocks do not change the currently published workflow or raw Firebase CLI access. |
| **High — Firebase configuration and App Check** | **Fixed and verified locally** for selected validation; live settings **require operator action**. | `scripts/generate-firebase-config.mjs` rejects missing values, recognizable production placeholders, known production resources in preview, and wrong project/database in production; the disabled job checks service-account JSON shape/project. It cannot establish credential validity, IAM, custom-domain ownership, app-ID/project association, App Check provider issuance or console-side enforcement. |
| **High — operations and recovery** | Runbook prepared; **requires owner/operator action**. | The runbook below defines roles, backup scope, recovery and exercise evidence without inventing RPO/RTO, owners or proof of an exercise. |
| **High — accessibility and device support** | Authentication defects **fixed and verified locally**; broader manual review **requires owner/operator action**. | Registration password mismatch now enters Material's error state and describes the confirmation input. Invalid submission focuses the first invalid input; the remember-device explanation is associated with its checkbox. Focused component tests run in jsdom, not real browsers or screen readers. Keyboard traversal, announcements, responsive layout and device checks remain unverified. |
| **High — data retention, host verification and launch policy** | **Deferred by policy / requires owner action.** | Legacy real-data inventory is blocked; Community deletion/retention, host provider, consent, document handling and privacy decisions remain unresolved. No policy was invented or real data accessed. |
| **Medium — dashboard malformed unread data** | **Unresolved verification gap.** | Aggregate tests cover valid and empty datasets; sum aggregation does not prove each stored value is numeric. See P6-10. |

### Session design boundary

**Current follow-up:** The dedicated [session security architecture](./phase-6-session-security-architecture.md)
records the direct access inventory, threat model, candidate designs, replay
and revocation blockers, and migration/rollback gates. Server-enforced expiry
remains an **unresolved critical security defect**; no partial enforcement or
production migration was introduced. Forced reauthentication requires owner
approval. The release decision remains **NO-GO**.

The latest isolated three-emulator prototype demonstrates refresh-stable
custom-token claims and prototype-only expiry/revocation checks, but also
reproduces native-token replay that creates both browser and remembered
sessions. An Identity Platform blocking-function alternative preserves its
claim through refresh in the emulator but changes it on password
reauthentication and has not solved secure mode selection. Neither is
implemented in Openstay; see the dedicated architecture for evidence,
limitations and the potential upgrade decision.

Firebase's standard ID token carries identity and `auth_time`, not the
browser's trustworthy remembered-mode selection or a unique device-session
identifier. A registry keyed only by UID and `auth_time` can collide across
concurrent sign-ins, and allowing an existing token to bootstrap repeatedly
can promote a copied short-lived session to remembered mode. Routine token
refresh must not extend a deadline. User-wide Firebase refresh-token
revocation affects other devices and existing ID tokens may remain usable
until expiration unless a server independently checks revocation; offline
sign-out cannot promise immediate server revocation.

A complete design must establish a replay-resistant, credential-bound
per-session identity and immutable mode/deadline, check revocation and expiry
on **all** sensitive callables and direct Firestore grants, preserve public
access and existing authorization checks, and handle registration, Google
and password authentication, refresh, reauthentication, account switching,
listener expiry, concurrent devices and sign-out. It must explicitly settle
how existing sessions are handled: forced reauthentication or a grace period
that leaves a temporary security gap. Local Auth emulator probes showed that
custom claims survived refresh but disappeared after password
reauthentication, and concurrent native sign-ins could have identical ID
tokens; emulator behavior is not a production guarantee. This work does not
silently pick a transition strategy or claim that a partial guard meets the
approved policy.

### Current remediation verification

The following results are from this remediation, not claims about production:

| Exact command | Result |
|---|---|
| `npm test -- --watch=false --include=src/app/features/authentication/shared/auth-page.component.spec.ts --include=src/app/features/authentication/shared/auth-page.login.spec.ts` | 20 focused authentication component tests passed. An intermediate run failed while adding the tests because Angular Material deliberately omits `aria-invalid` for an empty required input; the test was corrected to exercise a nonempty invalid email. An earlier intermediate type-check failure was corrected. |
| `./node_modules/.bin/ng test --watch=false --isolate --include=app/core/auth/auth-session-policy.spec.ts --include=app/core/auth/auth.service.spec.ts` | 17 client session tests passed; not server-enforcement evidence. |
| `npm run test:hosting` | 185 tests passed against isolated `demo-openstay` Auth/Firestore emulators; the command also built Functions. |
| `npm run test:rules` | 185 Firestore Rules tests passed on the isolated demo emulator. |
| `npm run test:storage` | 1 Storage Rules test passed on the isolated demo emulator. |
| `npm test -- --watch=false` | 50 files, 295 tests passed when run separately. An earlier run concurrent with emulator tests produced no test summary and is not counted as evidence. |
| `npm run lint` | Angular application and spec TypeScript checks passed. |
| `npm run build` | Angular browser/server build passed when run separately. The earlier concurrent build was terminated with exit 143; its cause was not established. |
| `npm --prefix functions run build` | Functions TypeScript build passed after source review. |
| `npm run test:config` | 12 tests passed, including disabled deployment, known-resource separation, placeholder rejection and credential-shape checks. |
| `cmp -s firestore.rules firebase/firestore.rules` | Passed; Rules copies are byte-identical. |
| `node --check scripts/generate-firebase-config.mjs && node --check scripts/validate-firebase-deployment.mjs && node --check .github/workflows/deploy-policy.test.mjs` | Passed. |
| `git diff --check` | Passed. |
| `gh api repos/sairampasupuleti42/openstay/environments/production --jq '{name:.name, protection_types:[.protection_rules[].type], deployment_branch_policy:.deployment_branch_policy}'` | Read-only response: `protection_types: []`, `deployment_branch_policy: null`. No secrets were read. |
| `gh api repos/sairampasupuleti42/openstay/branches/main/protection --jq '{required_reviews:(.required_pull_request_reviews != null), required_status_checks:(.required_status_checks != null), enforce_admins:.enforce_admins.enabled, required_linear_history:.required_linear_history.enabled}'` | HTTP 403; branch protection remains unknown. |

Two additional exploratory Auth-emulator probes used synthetic local
accounts: custom-claim refresh/reauthentication and concurrent native
sign-ins. Their `node -e` invocations are retained in the session transcript,
not as reusable repository tests. The first custom-claim probe failed because
the Admin SDK import path was incorrect; the corrected probe and the
concurrent probe completed. They do not prove deployed Firebase behavior.
No production restore, deployment, provider verification or manual
accessibility/device exercise was performed.

Starting branch was `main` at
`a4e00300f223faa7ea3e0485db00ceb9a140c643`; the existing uncommitted changes
to this report were preserved. Current task changes affect
`.github/workflows/{ci.yml,deploy.yml,deploy-policy.test.mjs}`, `README.md`,
`package.json`, `scripts/{generate-firebase-config.mjs,generate-firebase-config.test.mjs,validate-firebase-deployment.mjs}`,
the authentication shared component, template and two specs, and this
report. The validator script is untracked; all other changed files are
unstaged, with no staged files. No unrelated changes were discarded.

## Recovery and operational runbook

This is a preparation checklist, not evidence that any backup, alert,
recovery objective, staffing or exercise exists. An authorized owner must
name a primary and backup operator, incident commander, security/privacy
contact, and escalation channel. Do not copy production data into a local
workspace. Release remains blocked until the owner records approved RPO
(maximum tolerable data loss measured in time) and RTO (maximum tolerable
service recovery time), separately for Firestore, Storage, authentication
and application service, and verifies that the actual backup frequency,
retention, dependencies and restore measurements meet those objectives.
No numerical targets are implied by this runbook.

### Release-control operator checklist

- The GitHub REST environment summary was read without secrets on 2026-12-07:
  `production` reported an empty protection-rule list and a null
  deployment-branch policy. The main branch protection endpoint returned HTTP
  403, so its status is unknown. No GitHub settings were changed.
- The committed workflow's push-to-`main` event can reach the live Hosting
  job if the GitHub environment does not stop it. The current uncommitted
  changes make that job unconditionally skip and make `npm run deploy` fail
  closed. They do not affect any remote workflow until separately published.
  The raw Firebase CLI and existing credentials remain outside this
  repository-controlled block.
- An authorized GitHub owner must establish and independently verify required
  reviewers, self-review and administrator-bypass restrictions where
  supported, allowed deployment branches, branch protection, ruleset
  bypasses, workflow-change reviewers and restrictions on deployment
  identities. Do not assume a named environment is protected merely because
  the workflow references it.
- The disabled deployment job must remain disabled until a separately
  authorized release and reviewed enabling change. An operator must verify
  the intended project, database, Hosting channel, client configuration,
  least-privilege service account, environment-scoped credentials and
  permission to deploy. A different project and credentials are required
  before a real staging/preview deployment; both existing `.firebaserc`
  aliases currently name `open-stay`.
- Known-resource preview checks cannot prove arbitrary custom domains,
  API keys or Firebase app IDs belong to a non-production project. An
  authorized Firebase operator must independently verify actual resource
  associations, Authentication providers/domains, App Check provider and
  console enforcement, deployed Rules/indexes, secret access, and debug-token
  absence. Target-specific local checks do not prove any live setting.

### Backup scope and verification

1. Inventory the actual project and database IDs, all application collections
   and subcollections, indexes, Rules, scheduled jobs and deployment
   configuration. Include account lifecycle state, moderation cases, linked
   audit and legal-hold metadata. Independently document Firebase Auth
   identities/configuration and provider settings: a Firestore backup does not
   restore them. Treat credentials and secrets as separate protected recovery
   assets, not as content to store in application exports.
2. The designated operator must choose and configure an approved Firestore
   managed backup/PITR or export strategy supported by the actual project,
   including encryption, isolation, least-privilege access, retention,
   integrity checks, cross-region requirements and cost. Verify coverage and
   backup freshness, and alert on missed or failed jobs. Neither the strategy
   nor its existence is established here. Firestore managed backups restore
   into a new database and do not include database TTL policies; validate
   those separately. See [Firestore backup and restore](https://firebase.google.com/docs/firestore/backups).
3. Inventory the actual Storage buckets and required object versions and
   metadata. Select an approved independent backup or supported soft-delete
   and versioning strategy, retention, access and restore procedure.
   Object Versioning alone does not protect against deletion of the bucket;
   soft-deleted objects require separate restoration and permissions. See
   [Cloud Storage Object Versioning](https://cloud.google.com/storage/docs/object-versioning).
4. Document how backup retention interacts with deletion requests,
   review-content expiry and legal holds. Restoring a backup must not silently
   republish previously deleted or expired private content. Privacy/legal
   review and a separately approved reconciliation process are prerequisites.

### Restore rehearsal and incident recovery

1. Declare the incident, record scope and timestamps, preserve security
   evidence, assign the incident commander, stop unauthorized changes and
   escalate suspected exposure to the security/privacy contact. Record
   decisions without logging private content, tokens or credentials.
2. Select a verified recovery point and create an isolated, access-restricted
   recovery environment. Ensure scheduled cleanup, messaging, notifications,
   external integrations and deployment triggers cannot act on live resources.
   Confirm the actual destination project, database and bucket before using
   provider-supported restore/import tools. A Firestore restore/import is not a
   substitute for restoring Storage objects or Firebase Auth configuration.
3. Restore Firestore into the isolated destination using the chosen supported
   backup/export procedure. Restore required Storage objects and metadata using
   the approved backup, version or soft-delete procedure. Restore source
   configuration and indexes separately, with Rules default-deny until
   validation; restrict recovery access.
4. Compare backup and restored counts and selected non-sensitive invariants;
   verify account status and deletion grace periods, valid open cases/appeals,
   holds, 180/365-day review retention, participant authorization, public
   projections, listing/request consistency and representative object
   integrity. Reconcile deletions and expired content against authoritative
   post-backup records before any exposure. Do not silently restore or
   republish deleted content.
5. Record recovery start, selected recovery point, completed restore,
   validation results, measured data-loss window and recovery duration,
   approvals, failures and remediation. Compare measurements against
   approved RPO/RTO. A return to service requires separate authorization,
   verified access controls, explicit communication and monitoring.

### Alerts, rollback and recovery evidence

- Assign owners and escalation for failed/stale backups, scheduler failures
  and backlogs, deletion retry failures, App Check/auth errors, deployment
  failures, unusual authorization denial rates, quotas, storage growth and
  budgets. Define thresholds and test delivery; none are asserted operational.
- Maintain a verified previous Hosting release, Functions artifacts, Rules and
  index source versions, and the approval path for rollback. During a real
  incident, the authorized operator must check compatibility between the
  selected version, deployed backend, current data and indexes, then validate
  authentication, restrictions and critical host/traveler journeys. Source or
  Hosting rollback does not undo data mutations, migrations or disclosure.
- A restore exercise must produce dated evidence of scope, recovery-point
  timestamp, target isolation, operator and approver, permissions, checksums
  or comparable integrity checks, representative authorization/retention
  validation, measured RPO/RTO and unresolved failures. Protect the evidence
  itself and avoid personal data.

### Accessibility and device checklist

Automated component tests are not a substitute for human or real-browser
verification. On approved non-production accounts, record browser, OS,
viewport, assistive technology and results for Android and desktop: keyboard
tab order and visible focus; login, registration, recovery and email
verification; screen-reader labels and errors; dialog focus and restoration;
200% zoom, responsive layouts and contrast; traveler discovery/request/stay/
review; host onboarding/listing/request decision; messaging, reporting and
account deletion/export. Check remember-device default and error/retry states.
No manual check is claimed complete here.

## Current release decision

### **NO-GO**

Local M5.1–M5.6 implementation paths and the tested Phase 6 changes pass the
listed checks. Material release gates remain: server-enforced session expiry
or explicit owner acceptance of the client-only boundary; production App
Check/configuration and deployed Rules/index verification; legacy review
retention state; Community deletion/retention policy; provider/consent/legal
decisions for identity verification; backup/restore, monitoring, incident and
rollback readiness; and manual accessibility/device verification. Local
emulator results do not waive these risks. M5.20's historical **NO-GO** remains
unchanged.

**Most useful next action:** resolve the automatic live-deployment protection
gap and obtain the owner's server-enforced session and Community-retention
decisions before considering release. A real-data inventory requires separate
authorization and a separately reviewed tool; this emulator-only inventory
cannot perform it. No production access or mutation is authorized by this
report.
