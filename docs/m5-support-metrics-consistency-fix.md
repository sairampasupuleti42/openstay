# Support metrics consistency fix

The [outstanding-issues register](./m5-outstanding-issues-reconciliation.md)
identified mixed-snapshot support metrics (I02). The support metrics callable
now reads staff authorization and all count aggregates in one Firestore
transaction and writes the access audit in that same transaction. The result
uses one transaction snapshot, including on retries after a conflicting
authorization change. It is not a guarantee that counts remain unchanged
after the transaction.

The existing `SUPPORT` permission, returned fields, minimum bucket size of
five, full suppression behavior and waiting-state handling are unchanged.
No new policy, role, schema, index or support capability is introduced. Aggregate
reads in a transaction can lock matched documents and increase contention;
runtime performance and Firestore integration remain to be verified in an
authorized environment.

Focused local fake-Firestore tests cover interleaved closure and assignment,
four/five assigned and unassigned thresholds, unsupported waiting cases,
and simulated transaction retries after role/restriction changes. These tests
do not establish Firestore server transaction or lock behavior. The separate
support conflict-scope decision remains unresolved. M5.20's **NO-GO** release
decision and its emulator, production and operational verification gates
remain unchanged.
