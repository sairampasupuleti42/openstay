# Phase 6: Review Moderation and Session Reliability

## Outcome

This implementation adds report-originated review moderation while preserving immediate anonymous rating-only publication. It also hardens client authentication initialization and token refresh without changing the fixed application-session deadlines or enabling persistent sign-in by default.

The historical M5.20 NO-GO release decision remains unchanged. These local checks do not constitute release approval.

## Review moderation

- Review reports are accepted only from the review subject. The server verifies the private review, anonymous public projection, completed stay, and participant identities. Idempotency, duplicate detection, and a per-member rate limit protect report intake. A report creates or updates a case; it does not hide a review or restrict an account.
- Staff queue, case, and action paths require active, unrestricted staff authorization and apply case conflict checks. Review hide/restore is case-linked and transactional, with validated state transitions, idempotency, concurrency protection, audit records, rating-aggregate updates, and generic author notifications. Review moderation does not apply account restrictions.
- Public projections remain anonymous and rating-only. Hiding removes the projection but preserves the review and moderation history.
- Authors have 30 days to submit one appeal per decision. Reviewers must be independent of the original decision maker and case conflicts. An overturned review appeal restores the projection and rating aggregate without erasing the original decision or audit history.
- Review-case records receive a 180-day retention deadline after closure. Explicit legal holds are audited and suspend deletion; review-case legal holds require super-admin authorization. Closed-case cleanup is transaction-based and retry-safe, protects open cases and unresolved appeals, and does not purge ordinary published reviews.
- Data export includes the requesting member's own review and safe appeal outcome fields. It omits reporter identities, staff notes, and investigation material; existing authorization, pagination, and byte limits remain in place.

## Authentication and session reliability

The client previously treated any `getIdTokenResult()` failure as an invalid session and signed the user out. A temporary token/network failure could therefore discard an otherwise valid signed-in state; subsequent authenticated actions could receive an unauthenticated response and show a sign-in prompt. The shared error mapper also had broad message matching that could classify unrelated errors as authentication failures.

The client now waits for Firebase Auth initialization before app actions, checks the current Firebase user and fixed application-session metadata, obtains a current token through Firebase's `getIdToken()` refresh behavior, and rechecks the UID before returning the user. Recoverable token-result failures no longer cause automatic sign-out. Firebase-confirmed expired/revoked sessions and reached application deadlines still invalidate the session. Account changes and sign-out continue to clear that identity's private cache. App Check, permission, and network failures retain distinct error handling; no unsafe write retry was added.

The precise cause of the reported live incident cannot be confirmed without runtime telemetry or reproducing it in an approved test environment. The client defect above is present in the prior code and is a concrete path to a repeated sign-in prompt; this change does not claim that every reported occurrence was caused by it.

Session policy remains unchanged: browser-session-only by default with an 8-hour fixed maximum; remembered-device persistence only by explicit opt-in, with a 30-day fixed maximum. Deadlines do not slide. Expiry is enforced client-side, so it is not a server-enforced session deadline and remains subject to client limitations.

## Indexes and rules

No moderation-specific composite index was added. The existing indexes cover the report intake, anonymous review projection, and author decision queries. No Firestore Rules were changed; `firestore.rules` and `firebase/firestore.rules` remain identical. The uncommitted index-file changes belong to pre-existing dashboard-accuracy work, not this implementation.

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
not the generic 730-day appeal policy. For an open review case, a decided
appeal and its action, operation, and audit records have no deletion deadline
until closure; closure assigns the review deadline. A decision after closure
uses the original closure deadline, even when the appeal is decided after it.
Open cases, unresolved appeals, and active holds continue to block cleanup.
Review-specific hold operations and events created after closure use the same
deadline. Generic community appeal and support retention are unchanged.

After the deadline and only when those protections no longer apply, the worker
may delete a hidden review, reports, case details, appeal submissions, and
associated operational records. Published reviews without a moderation case
are not purged. Before deleting review decisions, resolved appeals, and
case/hold audit events, the worker transactionally retains a minimal audit
record with decision or outcome and actor/timestamp identifiers, but no
free-text reasons, evidence, reporter identity, or staff notes. These
deterministically keyed records use `reviewCaseId` and the existing security
audit retention of 365 days from their creation; they do not prevent case
cleanup. The existing review-deletion audit remains non-expiring. Whether
decision and appeal summaries need preservation beyond the existing audit
retention remains a separate audit-policy question.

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

## Review appeal outcome export correction

Review exports previously looked only for the original appeal document; after
retention cleanup removed it, a restored published review no longer included
its appeal outcome. Export now falls back to the existing deterministic
review-appeal audit record when the original appeal is absent. The export
transaction validates the authenticated member's review ownership and stay
participation, then verifies the audit's owner, appeal, decision, review case,
record type, outcome, decision timestamp, and retention deadline. Missing or
expired history produces no outcome; malformed or mismatched history fails
the export page with a generic error. The fallback uses no client-supplied
member or decision identifier and requires no new index or migration.

The response retains the existing `moderationAppeal` fields. Before cleanup,
status and outcome come from the original appeal; after cleanup, a valid,
unexpired compact record supplies the decided status, outcome and timestamp.
For both paths `decisionReason` is now `null`: free-text reasons, evidence,
reporter details and staff identities are not exported. The correction does
not extend review/case retention or the 365-day compact audit deadline.
Once the compact record's deadline is reached, export does not use it even if
a legal hold delays its physical deletion. Records already deleted before the
compact-audit mechanism existed cannot be reconstructed by this change.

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

The separate owner decision about compact-audit retention remains outstanding;
the historical M5.20 **NO-GO** decision is unchanged.
