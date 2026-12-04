import {
  deserializeSingleEntity,
  type Entity,
  type EntityConstructor,
  envelopeEntityName,
  type Invalid,
  serializeEntity,
  type StoreFailure,
} from '@entifix/core';
import { Effect, Option } from 'effect';
import type { Db } from 'mongodb';

import { mongoUnitFault } from '../errors/translate-mongo-error.js';
import type { makeMongoUnitsOfWork } from './mongo-unit-of-work.js';

/**
 * Writes a record once under its own id, claimed as a command
 * ([ADR 0037](../../../../../docs/adr/0037-a-sheet-import-is-a-record-and-a-row-is-one-unit.md)):
 * two attempts racing on one key write one record, and the one that lost
 * answers the record that won — what an import's outcome is, so a resubmitted
 * sheet reports the import its first attempt made.
 *
 * Kept in the entity's own collection, `envelopeEntityName` of its class, and
 * claimed as `<collection>:<id>`.
 */
export const writeRecordOnce = <T extends Entity>(
  units: ReturnType<typeof makeMongoUnitsOfWork>,
  db: Db,
  entity: EntityConstructor<T>,
  record: T,
): Effect.Effect<T, StoreFailure | Invalid> =>
  Effect.gen(function* () {
    const collection = envelopeEntityName(entity);
    const outcome = yield* units.forDatabase(db).run(
      unit =>
        Effect.tryPromise({
          try: () =>
            unit.handle.db
              .collection(collection)
              .insertOne(
                { ...serializeEntity(entity, record), id: record.id },
                { session: unit.handle.session },
              ),
          catch: mongoUnitFault,
        }).pipe(Effect.as(record)),
      {
        claim: {
          kind: 'command',
          commandId: `${collection}:${String(record.id)}`,
        },
        replay: written => serializeEntity(entity, written),
      },
    );
    if (outcome._tag === 'committed') return outcome.value;
    // The body never aborts, so a unit not committed found the claim taken.
    const { replay } = outcome as Extract<
      typeof outcome,
      { readonly _tag: 'duplicate' }
    >;
    return (yield* deserializeSingleEntity(
      entity,
      Option.getOrUndefined(replay),
    )) as T;
  });
