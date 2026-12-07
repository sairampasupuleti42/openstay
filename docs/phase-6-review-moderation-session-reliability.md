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
