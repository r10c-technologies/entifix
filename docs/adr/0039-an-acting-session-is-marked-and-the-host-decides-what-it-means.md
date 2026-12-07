# 39. An acting session is marked, and the host decides what the mark means

- Status: Accepted
- Date: 2026-12-07
- Area: platform
- Read when: a host lets someone act for an organization they are not a member of, a policy has to decide on something other than the caller's roles, a request has to be traced back to an audited act, or about to put a marker in `attributes` and wonder why no service ever sees it

## Context

A consumer's operator opens and suspends shops, and needs an audited way into
one shop's data for support. The consumer's own decision record calls it a
crossing: a time-boxed session re-minted with the shop as its active
organization, recorded before it is minted, and carrying a marker "so a
downstream service can refuse write actions during a crossing if a domain wants
that, and so audit records are honest about who acted".

The marker had nowhere to go. Three facts in the service shell stood between
the token and every decision:

- **`claimsToPrincipal` names what it copies.** `TokenClaims` carries an index
  signature, so a host could sign any claim — but the principal a guard
  provides is rebuilt field by field, and `attributes` is set to `{}`. A claim
  the shell does not name never reaches a handler.
- **`permits` passes roles only.** `PolicySubject` has `attributes`, the ABAC
  seam, but the guard built the subject as `{ roles }`, and so did the two
  decisions `$metadata` and a verb's affordance take inside the entity API.
- **Nothing annotates a request with who acted.** A handler's log line names the
  route and the failure; an audit that wants to read a request back to the
  record of the act has no key to join on.

## Decision

**An acting session carries an `ActingMark` — `{ id, mode, endsAt }` — as the
`acting` claim, and the shell carries it unchanged to the principal, to the
policy subject and to every log line and span of the requests it guards.**

- `ActingMark` lives in `@entifix/core` beside the session cookies, with
  `actingMarkOf`, which narrows an untrusted value. A malformed claim is **no**
  mark, never half of one: a policy that reads `mode` must not see it without
  `id`.
- `TokenClaims.acting`, `RequestPrincipal.acting` and `PolicySubject.acting`
  are the same type. `claimsToPrincipal` narrows the claim through
  `actingMarkOf`.
- `policySubjectOf(principal)` builds the subject of **every** decision the
  shell takes — the guard, `$metadata`, and the verbs a record offers — so a
  host policy reading the mark sees the same caller in all three. A write the
  policy refuses is also an affordance the screen never offers.
- The session, permission and organization guards annotate the request with
  `acting.id` (`ACTING_ANNOTATION`), on the span and on every log line the
  handler writes.

**What the mark means is the host's.** entifix decides nothing from `mode`:
`makeStaticPolicyDecision` ignores it. A host that gives it a meaning — "a read
crossing may only read" — wraps the static policy and reads `subject.acting`.
The vocabulary of modes, who may open one, how long it lasts and where it is
recorded are the host's business, exactly as its roles are
([ADR 0007](0007-the-host-supplies-the-role-ladder.md)).

**It is named `acting`, not `crossing`.** The shell already has a
`CrossingGuard`: the service-to-service crossing, a service token plus a route
permission on behalf of a caller who holds no session. An acting session is a
person's session. The two must not be confused by a shared name.

## Consequences

- **The marker cannot be forged by a caller.** It is a claim of the verified
  token, exactly like `activeOrganizationId`; nothing on the request sets it.
- **Ending an act is the host's job.** The mark's `endsAt` is information, not
  enforcement: the token's own `exp` bounds every request, and a host minting
  an acting session sets the session's lifetime to the act's.
- **A host that never mints the claim sees no change.** `acting` is absent on
  every ordinary session; the subject is `{ roles }` as before.
- **Rich attributes still stay out of the token.** The mark is three stable
  scalars; it is not the precedent for copying `attributes` into claims.
