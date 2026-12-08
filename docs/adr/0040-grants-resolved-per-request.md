# 40. A host may resolve grants per request, and the policy still decides by lookup

- Status: Accepted
- Date: 2026-12-07
- Area: platform
- Read when: an organization defines roles of its own, a permission has to reach a principal that no token or static grant table can name, wiring `PrincipalGrantsTag`, or about to make `PolicyDecision.decide` asynchronous

## Context

[ADR 0007](0007-the-host-supplies-the-role-ladder.md) made the role ladder and
the grant table the host's. Both are code: the table maps a role **name** to
permissions, and a token carries names only, so a policy edit ships on deploy
and never waits out an issued token.

A consumer lets each organization define roles for its own staff — "cashier",
"stockroom" — and assign them per membership. Such a role is **data**, invented
by a customer last week, and three places it could have gone are each wrong:

- **The grant table.** It is built once at the composition root. A role that
  did not exist at boot is not in it.
- **The token.** Resolved permissions in a claim freeze the grant until the
  token refreshes, grow the token with every permission, and put the grant in
  the hands of whoever holds the token — the opposite of deriving it at the
  consumer.
- **`decide` doing the lookup.** `PolicyDecision.decide` is synchronous on
  purpose: it runs on the guard, on `$metadata` and on every verb's affordance,
  and a lookup that may do IO turns each of those into an effect and every
  caller of the port with it.

## Decision

**The subject carries resolved grants; the host resolves them once per
request, before any decision.**

1. `PolicySubject.grants?: readonly Permission[]` sits beside `roles`.
   `makeStaticPolicyDecision` permits a request that **either** the role table
   or the resolved grants cover, under the one wildcard rule — `grantsAllow`,
   which `can` now uses too. `decide` stays a lookup.
2. `RequestPrincipal.grants?` carries them on the principal, and
   `policySubjectOf` passes them on, so the guard, `$metadata` and a verb's
   link decide alike — the same rule ADR 0039 set for the acting mark.
3. `PrincipalGrantsTag` in `@entifix/service-shell` is an **optional** service:
   `(principal) => Effect<readonly Permission[]>`. `resolveRequestPrincipal`
   calls it once a token verifies and never for a request without one. A host
   that binds none decides on roles alone, exactly as before.
4. The resolver cannot fail. What a failed lookup grants is the host's policy,
   stated in the resolver: answering nothing is fail-closed. Its cost is the
   host's too — it runs on every verified request, so a remote lookup belongs
   behind a cache the host sizes.

## Consequences

- **Additive.** No call site changes; a host without a resolver sees no
  difference, and a subject without `grants` decides as it did.
- **Revocation is the host's TTL.** Removing a permission from a role reaches a
  service when its resolver's cache expires, not when a token refreshes. The
  host states that bound; the framework holds no cache.
- **One resolution per request, not per decision.** A page of records with a
  verb each asks the resolver once.
- **The nav is not served by this.** A browser filtering navigation needs the
  same permissions, and gets them from whatever endpoint the host serves over
  its resolver; the static `can` cannot see grants a host resolved.
