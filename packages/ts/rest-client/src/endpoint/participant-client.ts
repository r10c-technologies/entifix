import {
  currentRemainingMs,
  DEADLINE_HEADER,
  decodeProblem,
  type EntifixFailure,
  formatIdempotencyKey,
  IDEMPOTENCY_KEY_HEADER,
  Internal,
  PROBLEM_CONTENT_TYPE,
  ProtocolFailure,
  Timeout,
  Unavailable,
} from '@entifix/core';
import {
  type ParticipantCall,
  type ParticipantClient,
  ParticipantClientTag,
} from '@entifix/transactions';
import { Effect, Layer, Redacted } from 'effect';
import { HttpClient, HttpClientRequest } from 'effect/http';

/** Where one participant is reached, and the token it takes. */
export interface ParticipantAddress {
  readonly baseUrl: string;
  /** The crossing token this caller presents to that participant. */
  readonly crossingToken: Redacted.Redacted<string>;
}

/** The header a crossing token travels in. */
const CROSSING_TOKEN_HEADER = 'x-crossing-token';
/** The header a crossing names the organization it acts for in. */
const ORGANIZATION_HEADER = 'x-organization-id';

const parse = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
};

/**
 * Socket errors raised before a single byte of the request was written: the
 * participant refused the connection, or its name or route does not exist.
 * A reset or a timeout is not here — the request may have arrived.
 */
const UNSENT_CODES = new Set([
  'ECONNREFUSED',
  'ENOTFOUND',
  'EAI_AGAIN',
  'ENETUNREACH',
  'EHOSTUNREACH',
]);

/** The error codes along a cause chain, outermost first, a bounded walk. */
const codesOf = (error: unknown): readonly string[] => {
  const codes: string[] = [];
  let current: unknown = error;
  for (
    let depth = 0;
    depth < 8 && typeof current === 'object' && current !== null;
    depth++
  ) {
    const { code, cause, reason } = current as {
      readonly code?: unknown;
      readonly cause?: unknown;
      readonly reason?: unknown;
    };
    if (typeof code === 'string') codes.push(code);
    current = reason ?? cause;
  }
  return codes;
};

/**
 * Whether an `HttpClient` failure proves the request never left: a URL or a
 * body that could not be built, or a socket error from {@link UNSENT_CODES}.
 */
export const requestNeverSent = (error: unknown): boolean => {
  const reason = (error as { readonly reason?: { readonly _tag?: unknown } })
    .reason;
  if (reason?._tag === 'InvalidUrlError' || reason?._tag === 'EncodeError')
    return true;
  return codesOf(error).some(code => UNSENT_CODES.has(code));
};

/** The step's path with each `:name` taken from the call's inputs. */
const pathOf = (call: ParticipantCall, path: string) =>
  path.replace(/:([A-Za-z0-9_]+)/g, (_match, name: string) =>
    encodeURIComponent(String(call.inputs[name] ?? '')),
  );

/**
 * Calls participants over HTTP, as the slip pinned each step's call
 * ([ADR 0016](../../../../../docs/adr/0016-a-flow-engine-port-and-a-durable-workflow-adapter.md)):
 * the crossing token the participant takes, the step's `Idempotency-Key`, the
 * flow's remaining deadline, the organization the inputs name, and the inputs
 * themselves as a flat JSON body — what the participant's own route declares,
 * never a wrapper of the flow's. A refusal decodes into the failure the participant
 * sent, by its code; a body that is not a problem is `protocol`; no answer at
 * all is `unavailable`, with `sent: false` when the request provably never left. A step with no call — the commit point that names no
 * participant — answers at once.
 */
export const makeHttpParticipantClient = (
  client: HttpClient.HttpClient,
  participants: Readonly<Record<string, ParticipantAddress>>,
): ParticipantClient => ({
  call: request =>
    Effect.gen(function* () {
      const target =
        request.kind === 'action'
          ? request.step.call
          : request.step.compensation;
      if (target === undefined) return undefined;
      const name = request.step.participant ?? '';
      const address = participants[name];
      if (address === undefined)
        return yield* Effect.fail(new Internal() as EntifixFailure);
      const dependency = `${name} ${target.method} ${target.path}`;

      const remaining = yield* currentRemainingMs;
      if (remaining === 0)
        return yield* Effect.fail(new Timeout({ dependency }));

      const organizationId = request.inputs['organizationId'];
      const outgoing = HttpClientRequest.make(target.method)(
        `${address.baseUrl}${pathOf(request, target.path)}`,
      ).pipe(
        HttpClientRequest.setHeaders({
          accept: 'application/json',
          [CROSSING_TOKEN_HEADER]: Redacted.value(address.crossingToken),
          [IDEMPOTENCY_KEY_HEADER]: formatIdempotencyKey(
            request.idempotencyKey,
          ),
          ...(typeof organizationId === 'string'
            ? { [ORGANIZATION_HEADER]: organizationId }
            : {}),
          ...(remaining === undefined
            ? {}
            : { [DEADLINE_HEADER]: String(remaining) }),
        }),
        target.method === 'GET'
          ? (outgoing: HttpClientRequest.HttpClientRequest) => outgoing
          : HttpClientRequest.bodyText(
              JSON.stringify(request.inputs),
              'application/json',
            ),
      );

      const response = yield* client
        .execute(outgoing)
        .pipe(
          Effect.mapError(error =>
            requestNeverSent(error)
              ? new Unavailable({ dependency, sent: false })
              : new Unavailable({ dependency }),
          ),
        );
      const text = yield* response.text.pipe(
        Effect.mapError(() => new Unavailable({ dependency })),
      );
      if (response.status < 400) return text === '' ? undefined : parse(text);
      const isProblem =
        response.headers['content-type']?.startsWith(PROBLEM_CONTENT_TYPE) ===
        true;
      return yield* Effect.fail(
        isProblem
          ? decodeProblem(parse(text), response.status)
          : new ProtocolFailure({
              reason: `${dependency} answered ${String(response.status)} without a problem body`,
              upstreamStatus: response.status,
            }),
      );
    }),
});

/** The HTTP participant client over the host's `HttpClient`. */
export const HttpParticipantClientLayer = (
  participants: Readonly<Record<string, ParticipantAddress>>,
) =>
  Layer.effect(
    ParticipantClientTag,
    Effect.map(HttpClient.HttpClient, client =>
      makeHttpParticipantClient(client, participants),
    ),
  );
