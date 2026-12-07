import type { ActingMark, EntityId, Internal } from '@entifix/core';
import { Context } from 'effect';
import { Effect } from 'effect/Effect';

import type { TokenFailure } from './token-failures.js';

/**
 * The claims a stateless access token carries between the perimeter that mints
 * it and the services that verify it. Kept small on purpose: everything here is
 * copied into every request and can only refresh when a new token is minted, so
 * only authorization-critical, stable subject data belongs in it. Richer or
 * volatile state stays in the session record and is read on demand.
 */
export interface TokenClaims {
  /** Canonical user id — the value services key their data against. */
  readonly userId: EntityId;
  /** Upstream identity subject that authenticated the session. */
  readonly subject: string;
  /** The session id the token was minted from; the revocation linkage. */
  readonly sessionId: string;
  readonly roles: readonly string[];
  /**
   * The organization this session is acting for, and the value every
   * tenant-plane storage handle is resolved from.
   *
   * A property of the **session**, not of the user: a party may hold several
   * memberships, and switching re-mints the token. Absent for a session with no
   * organization — a buyer, or an operator, who holds no tenant scope at all.
   *
   * Note this is a *routing* key, not an authorization input. Grants still come
   * from `roles` resolved at the consumer.
   */
  readonly activeOrganizationId?: string;
  /**
   * Which population the session belongs to — a buyer, a vendor's staff, or
   * platform staff. Typed as a plain string here because the closed set lives
   * in the business layer (`PartyRoles` in `business-ts-party-management`),
   * which this layer may not import; consumers narrow it, exactly as they
   * already do for `roles`.
   *
   * It exists because the alternative was inferring it from an *absent*
   * `activeOrganizationId`, which cannot tell a buyer from an operator — two
   * populations whose reach differs enormously. A capability that sensitive
   * must not be signalled by a missing field.
   *
   * Like `activeOrganizationId` this is routing/context, not a grant: what a
   * principal may do still comes from `roles` resolved at the consumer.
   */
  readonly partyRole?: string;
  /**
   * The party behind the account — the `Individual` id that domains recording a
   * party key against, and the value a `ProductOrder.buyerId` holds.
   *
   * It is carried because the hop from an account to a party exists in exactly
   * one store, the one that mints this token. A service scoping a read to the
   * caller's own records needs the party and cannot derive it from
   * {@link TokenClaims.userId} without reading another slice's collections.
   *
   * Absent for an account with no party record. A consumer must read the
   * absence as *no party* — scoping to nothing — never as *any party*.
   *
   * Like `activeOrganizationId` and `partyRole` this is context, not a grant:
   * it says whose records these are, never what may be done with them.
   */
  readonly partyId?: string;
  /**
   * The business domains the acting organization is provisioned for — the
   * second assignment ceiling beside the role, carried so a server-rendered menu can
   * shape itself without a lookup on every render.
   *
   * Absent for a session with no organization, and that is **not** the same as
   * an empty list: an operator holds no tenant scope, so the ceiling does not
   * apply at all, while a member of an organization provisioned for nothing is
   * entitled to nothing. Consumers therefore decide from
   * {@link TokenClaims.activeOrganizationId} whether to consult this at all.
   *
   * Plain strings for the same reason `roles` is: the domain names live in the
   * business layer, which this one may not import.
   *
   * Like `activeOrganizationId` and `partyRole` this is context, not a grant.
   */
  readonly entitlements?: readonly string[];
  /**
   * Present only on an **acting session** — one opened to act for an
   * organization its holder is no member of (ADR 0039). Like the fields above
   * it is context, not a grant: the host's policy reads it and decides.
   */
  readonly acting?: ActingMark;
  /** Room for a few extra stable claims without a type change. */
  readonly [key: string]: unknown;
}

/**
 * Signs and verifies short-lived access tokens. The perimeter provides it to
 * mint a token from a resolved session; every downstream service provides it to
 * verify one statelessly (no store round trip on the hot path). Vendor-neutral:
 * a `jose`/HS256 adapter backs it now, an RS256/JWKS one can later without
 * touching a consumer.
 */
export interface TokenService {
  /** Sign the claims into a compact token that expires after `ttlSeconds`. */
  sign(claims: TokenClaims, ttlSeconds: number): Effect<string, Internal>;
  /** Verify signature + expiry and return the claims, or fail. */
  verify(token: string): Effect<TokenClaims, TokenFailure>;
}

/** DI tag the composition root binds to a concrete {@link TokenService}. */
export class TokenServiceTag extends Context.Service<
  TokenServiceTag,
  TokenService
>()('TokenServiceTag') {}
