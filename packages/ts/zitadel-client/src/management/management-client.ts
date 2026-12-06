import { ProtocolFailure } from '@entifix/core';
import { Context, Effect, Layer } from 'effect';

import {
  ProviderAnswered,
  type ProviderFailure,
  providerFailure,
} from '../errors.js';

/** How the management client reaches an instance. */
export interface ZitadelManagementConfig {
  readonly issuer: string;
  /**
   * Personal access token of the seed machine user. Zitadel mints it at first
   * init and `infra/local/ensure.sh` extracts it, so it is per-instance and
   * disposable rather than a configured constant.
   */
  readonly personalAccessToken: string;
}

/** A human user as this client cares about it. */
export interface ZitadelUser {
  readonly userId: string;
  readonly username: string;
  readonly email?: string;
  readonly emailVerified: boolean;
  readonly displayName?: string;
  readonly active: boolean;
}

/** What it takes to create one. */
export interface ZitadelHumanInput {
  readonly username: string;
  readonly email: string;
  readonly emailVerified?: boolean;
  readonly givenName: string;
  readonly familyName: string;
  readonly displayName?: string;
  /** Optional: a user created without one signs in through a social provider. */
  readonly password?: string;
  readonly passwordChangeRequired?: boolean;
}

/** What to ask the event store for. */
export interface ZitadelEventQuery {
  /** Event types to match, e.g. `user.deactivated`. */
  readonly eventTypes: readonly string[];
  /** Oldest event to return, as an ISO timestamp. */
  readonly since: string;
  /** Page size. The caller sweeps on an interval, so this is a ceiling. */
  readonly limit: number;
}

/**
 * One event, reduced to what a reconciler needs.
 *
 * ⚠️ **`payload` is deliberately dropped.** A `user.human.added` event carries
 * the user's `encodedHash` — a bcrypt hash of their password — and this fleet
 * has no reason to hold one, log one, or move one across a process boundary.
 * What a reconciler acts on is *which user* and *when*, which is the whole of
 * this shape.
 */
export interface ZitadelEvent {
  /** The aggregate the event is about — for a user event, the user id. */
  readonly subject: string;
  /** The event's own type, e.g. `user.locked`. */
  readonly type: string;
  /** When the instance recorded it, as an ISO timestamp. */
  readonly createdAt: string;
}

interface V1EventRow {
  readonly aggregate?: { readonly id?: string };
  readonly type?: { readonly type?: string };
  readonly creationDate?: string;
}

/**
 * How the invitation mail reads. Both optional: without them the instance's
 * own login UI and its own name are used.
 */
export interface ZitadelInviteOptions {
  /**
   * Where the mail's link points, with Zitadel's placeholders — `{{.UserID}}`,
   * `{{.Code}}`, `{{.OrgID}}` — for a host that serves its own landing page.
   */
  readonly urlTemplate?: string;
  /** The application name the mail says the user is invited to. */
  readonly applicationName?: string;
}

export interface ZitadelManagement {
  findUserByEmail(
    email: string,
  ): Effect.Effect<ZitadelUser | null, ProviderFailure>;
  getUser(userId: string): Effect.Effect<ZitadelUser | null, ProviderFailure>;
  createHuman(input: ZitadelHumanInput): Effect.Effect<string, ProviderFailure>;
  updateProfile(
    userId: string,
    profile: {
      readonly givenName: string;
      readonly familyName: string;
      readonly displayName?: string;
    },
  ): Effect.Effect<void, ProviderFailure>;
  setActive(
    userId: string,
    active: boolean,
  ): Effect.Effect<void, ProviderFailure>;
  /** Compensating delete. Used when a provisioning half-write must be undone. */
  deleteUser(userId: string): Effect.Effect<void, ProviderFailure>;
  /**
   * Ask the instance to mail the user an invitation: a one-time code that
   * lets them set their own first credential. The mail is Zitadel's, through
   * whatever SMTP the instance is configured with, so a host never sees the
   * code and never sets a password for anyone.
   *
   * Calling it again replaces the earlier code: a lost or expired invitation
   * is re-sent, not stacked.
   */
  createInviteCode(
    userId: string,
    options?: ZitadelInviteOptions,
  ): Effect.Effect<void, ProviderFailure>;
  /**
   * Lifecycle events the instance recorded, oldest first, from a cursor.
   *
   * The one read here that is not about a single user: it answers "what
   * happened while I was not listening". Zitadel's Actions v2 target is
   * `restAsync` — it sends the call and ignores the response, and it does not
   * retry — so an event fired while auth-service is down is gone for good.
   */
  searchEvents(
    query: ZitadelEventQuery,
  ): Effect.Effect<readonly ZitadelEvent[], ProviderFailure>;
}

export class ZitadelManagementTag extends Context.Service<
  ZitadelManagementTag,
  ZitadelManagement
>()('ZitadelManagementTag') {}

interface V1UserRow {
  readonly id?: string;
  readonly userName?: string;
  readonly state?: string;
  readonly human?: {
    readonly profile?: { readonly displayName?: string };
    readonly email?: {
      readonly email?: string;
      readonly isEmailVerified?: boolean;
    };
  };
}

interface V2User {
  readonly userId?: string;
  readonly username?: string;
  readonly state?: string;
  readonly human?: {
    readonly profile?: { readonly displayName?: string };
    readonly email?: { readonly email?: string; readonly isVerified?: boolean };
  };
}

const ACTIVE = 'USER_STATE_ACTIVE';

/**
 * The slice of Zitadel's management API a host drives.
 *
 * Only user lifecycle: everything about *credentials* — passwords, TOTP, linked
 * social accounts, recovery — is Zitadel's alone and has no method here on
 * purpose. A host must not be able to read or set a credential, because the
 * whole point of delegating authentication is that it holds none.
 *
 * Endpoints are a deliberate mix of API versions, matching what Zitadel v4
 * actually offers: search is v1 (the v2 surface has no equivalent email query),
 * everything else is v2.
 */
export const makeZitadelManagement = (
  config: ZitadelManagementConfig,
): ZitadelManagement => {
  const base = config.issuer.replace(/\/$/, '');

  const call = <T>(
    method: string,
    path: string,
    body?: unknown,
  ): Effect.Effect<T, ProviderFailure> =>
    Effect.tryPromise({
      try: async () => {
        const response = await fetch(`${base}${path}`, {
          method,
          headers: {
            authorization: `Bearer ${config.personalAccessToken}`,
            'content-type': 'application/json',
          },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        });
        const text = await response.text();
        const payload = text === '' ? {} : (JSON.parse(text) as unknown);
        if (!response.ok) {
          const message =
            (payload as { message?: string }).message ??
            `${method} ${path} answered ${String(response.status)}`;
          throw new ProviderAnswered(response.status, message);
        }
        return payload as T;
      },
      catch: providerFailure,
    });

  const findUserByEmail = (email: string) =>
    call<{ result?: readonly V1UserRow[] }>(
      'POST',
      '/management/v1/users/_search',
      {
        queries: [
          {
            emailQuery: {
              emailAddress: email,
              method: 'TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE',
            },
          },
        ],
      },
    ).pipe(
      Effect.map(payload => {
        const row = (payload.result ?? [])[0];
        if (row?.id === undefined) return null;
        return {
          userId: row.id,
          username: row.userName ?? '',
          email: row.human?.email?.email,
          emailVerified: row.human?.email?.isEmailVerified === true,
          displayName: row.human?.profile?.displayName,
          active: row.state === ACTIVE,
        } satisfies ZitadelUser;
      }),
    );

  const getUser = (userId: string) =>
    call<{ user?: V2User }>('GET', `/v2/users/${userId}`).pipe(
      Effect.map(payload => {
        const user = payload.user;
        if (user?.userId === undefined) return null;
        return {
          userId: user.userId,
          username: user.username ?? '',
          email: user.human?.email?.email,
          emailVerified: user.human?.email?.isVerified === true,
          displayName: user.human?.profile?.displayName,
          active: user.state === ACTIVE,
        } satisfies ZitadelUser;
      }),
      // A deleted or never-existing id is a `404`, which is an answer rather
      // than a failure: callers ask precisely because they do not know.
      Effect.catch(error =>
        /404|NotFound|doesn't exist/i.test(error.message)
          ? Effect.succeed(null)
          : Effect.fail(error),
      ),
    );

  const createHuman = (input: ZitadelHumanInput) =>
    call<{ userId?: string }>('POST', '/v2/users/human', {
      username: input.username,
      profile: {
        givenName: input.givenName,
        familyName: input.familyName,
        ...(input.displayName === undefined
          ? {}
          : { displayName: input.displayName }),
      },
      email: {
        email: input.email,
        isVerified: input.emailVerified === true,
      },
      ...(input.password === undefined
        ? {}
        : {
            password: {
              password: input.password,
              changeRequired: input.passwordChangeRequired === true,
            },
          }),
    }).pipe(
      Effect.flatMap(payload =>
        payload.userId === undefined
          ? Effect.fail(
              new ProtocolFailure({
                reason: 'zitadel accepted the user but returned no id',
              }),
            )
          : Effect.succeed(payload.userId),
      ),
    );

  const updateProfile = (
    userId: string,
    profile: {
      readonly givenName: string;
      readonly familyName: string;
      readonly displayName?: string;
    },
  ) =>
    call<unknown>('PUT', `/v2/users/human/${userId}`, { profile }).pipe(
      Effect.asVoid,
    );

  const setActive = (userId: string, active: boolean) =>
    call<unknown>(
      'POST',
      `/v2/users/${userId}/${active ? 'reactivate' : 'deactivate'}`,
      {},
    ).pipe(Effect.asVoid);

  const deleteUser = (userId: string) =>
    call<unknown>('DELETE', `/v2/users/${userId}`).pipe(Effect.asVoid);

  /**
   * `sendCode` rather than `returnCode`: the code goes to the user's inbox and
   * never through the host, which is the same line `createHuman` draws by
   * taking no password on the admin path.
   */
  const createInviteCode = (userId: string, options?: ZitadelInviteOptions) =>
    call<unknown>('POST', `/v2/users/${userId}/invite_code`, {
      sendCode: {
        ...(options?.urlTemplate === undefined
          ? {}
          : { urlTemplate: options.urlTemplate }),
        ...(options?.applicationName === undefined
          ? {}
          : { applicationName: options.applicationName }),
      },
    }).pipe(Effect.asVoid);

  /**
   * ⚠️ **Snake_case, and that is the API rather than a slip.** The admin event
   * search takes `event_types`, `creation_date` and `asc` while every other
   * call in this module takes camelCase — the v1 surface and the v2 surface do
   * not agree, and this is the one v1 endpoint with a body.
   *
   * `asc: true` because a reconciler advances a cursor: processing newest-first
   * and then storing the newest timestamp would skip everything behind a page
   * boundary.
   *
   * A row missing its aggregate id is dropped rather than failing the sweep.
   * There is nothing to act on, and one malformed row must not stop the ones
   * behind it from being reconciled.
   */
  const searchEvents = (query: ZitadelEventQuery) =>
    call<{ events?: readonly V1EventRow[] }>(
      'POST',
      '/admin/v1/events/_search',
      {
        asc: true,
        limit: query.limit,
        creation_date: query.since,
        event_types: query.eventTypes,
      },
    ).pipe(
      Effect.map(payload =>
        (payload.events ?? []).flatMap(row => {
          const subject = row.aggregate?.id;
          const type = row.type?.type;
          if (
            typeof subject !== 'string' ||
            typeof type !== 'string' ||
            typeof row.creationDate !== 'string'
          ) {
            return [];
          }
          return [{ subject, type, createdAt: row.creationDate }];
        }),
      ),
    );

  return {
    findUserByEmail,
    getUser,
    createHuman,
    updateProfile,
    setActive,
    deleteUser,
    createInviteCode,
    searchEvents,
  };
};

/** Binds {@link ZitadelManagementTag} from a resolved configuration. */
export const ZitadelManagementLayer = (
  config: ZitadelManagementConfig,
): Layer.Layer<ZitadelManagementTag> =>
  Layer.succeed(ZitadelManagementTag, makeZitadelManagement(config));
