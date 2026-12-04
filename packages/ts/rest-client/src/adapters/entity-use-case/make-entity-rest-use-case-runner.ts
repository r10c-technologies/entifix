import {
  type BulkOutcome,
  type Entity,
  type EntityConstructor,
  type EntityUseCaseRunner,
  extractMetaEntity,
  formatIdempotencyKey,
  IDEMPOTENCY_KEY_HEADER,
  ProtocolFailure,
  toWireSelection,
} from '@entifix/core';
import { Effect } from 'effect';

import { performHttpRequestThroughFetch } from '../../clients/fetch/index.js';
import { buildEntityRestAdapterMixins as adapterMixins } from '../entity-rest/build-entity-rest-adapter-mixins/index.js';
import { readWriteResponse } from '../entity-rest/read-write-response.js';
import type { BuildEntityRestOptions } from '../entity-rest/types.js';

/**
 * Runs an entity's verbs against the service that serves them, at the path the
 * shell derives from each verb's key and binding — under the same base URL the
 * entity's other adapters use, so a same-origin proxy is followed the same way
 * ([ADR 0020](../../../../../../docs/adr/0020-endpoints-are-descriptors-and-the-shell-builds-an-httpapi.md)).
 *
 * A refusal arrives as the failure the service sent, decoded from its problem
 * body, so a screen shows the coded message rather than a generic error. A
 * verb that starts a flow answers `202 flowAccepted` and runs as pending; any
 * other success is settled with the `data` of what the service answered.
 *
 * ⚠️ **Every call carries its own `Idempotency-Key`.** A verb's route may be
 * remembered at the edge (`idempotent: 'edge'`), and the shell refuses such a
 * request without a key (`idempotencyKeyMissing`) — so a runner that sent none
 * could reach no such verb at all, while a hermetic suite that stubs the
 * service never noticed. The key is minted once per call, so a transport retry
 * inside it is the same request; a second click is a second decision and gets
 * a key of its own. A route that is not idempotent ignores the header.
 */
export const makeEntityRestUseCaseRunner = <TEntity extends Entity>(
  entityConstructor: EntityConstructor<TEntity>,
  { uriConfig, configuration }: BuildEntityRestOptions,
): EntityUseCaseRunner => {
  const metaEntity = extractMetaEntity(entityConstructor);
  const name = metaEntity.key ?? metaEntity.name;
  const baseUrl = (id?: string) =>
    adapterMixins.buildEntityBaseUrl(configuration, { uriConfig }, name, id);
  const keyed = () => ({
    [IDEMPOTENCY_KEY_HEADER]: formatIdempotencyKey(
      globalThis.crypto.randomUUID(),
    ),
  });

  return {
    run: (useCase, id, payload) =>
      Effect.gen(function* () {
        const url = yield* baseUrl(
          useCase.binding === 'entity' && id != null ? String(id) : undefined,
        );
        const response = yield* performHttpRequestThroughFetch<{
          readonly data?: unknown;
        }>({
          method: 'POST',
          url: `${url}/${useCase.key}`,
          // A verb's input travels as its JSON body; a verb that takes none
          // is posted empty, as it always was.
          ...(payload === undefined
            ? { headers: keyed() }
            : {
                headers: { ...keyed(), 'Content-Type': 'application/json' },
                body: payload,
              }),
        });
        return yield* readWriteResponse(response, () =>
          Effect.succeed(response.body?.data),
        );
      }),
    bulk: (useCase, selection) =>
      Effect.gen(function* () {
        const url = yield* baseUrl();
        // The wire form, never the selection itself: a `Set` serializes to
        // `{}`, so a selection sent raw would lose its ids.
        const response = yield* performHttpRequestThroughFetch<{
          readonly data?: unknown;
        }>({
          method: 'POST',
          url: `${url}/${useCase.key}`,
          headers: { ...keyed(), 'Content-Type': 'application/json' },
          body: { selection: toWireSelection(selection) },
        });
        // A bulk answer is a `bulkOutcome` envelope, one outcome per record in
        // its `data`; anything else is a peer speaking something else.
        const outcomes = response.body?.data;
        if (!Array.isArray(outcomes)) {
          return yield* new ProtocolFailure({
            reason:
              'a bulk answer carries its outcomes in a bulkOutcome envelope',
          });
        }
        return outcomes as readonly BulkOutcome[];
      }),
  };
};
