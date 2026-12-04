import { accessor, type Entity, entity, type EntityId } from '@entifix/core';
import { makeFakeMongoDb } from '@entifix/testing-unit/drivers';
import { Effect } from 'effect';
import type { Db } from 'mongodb';
import { describe, expect, it } from 'vitest';

import {
  makeMongoUnitsOfWork,
  type MongoSessionSource,
} from './mongo-unit-of-work.js';
import { writeRecordOnce } from './record-once.js';

@entity({ key: 'widget-import' })
class WidgetImport implements Entity {
  #id?: EntityId;
  #fileName = '';

  @accessor()
  get id(): EntityId {
    return this.#id;
  }
  set id(value: EntityId) {
    this.#id = value;
  }

  @accessor()
  get fileName(): string {
    return this.#fileName;
  }
  set fileName(value: string) {
    this.#fileName = value;
  }
}

const recordOf = (fileName: string) => {
  const record = new WidgetImport();
  record.id = 'imp-1';
  record.fileName = fileName;
  return record;
};

describe('writeRecordOnce', () => {
  it('writes a record once, and answers the stored one to a second attempt', async () => {
    const fake = makeFakeMongoDb();
    const units = makeMongoUnitsOfWork(fake as unknown as MongoSessionSource);
    const db = fake.db as Db;

    const first = await Effect.runPromise(
      writeRecordOnce(units, db, WidgetImport, recordOf('first.csv')),
    );
    const second = await Effect.runPromise(
      writeRecordOnce(units, db, WidgetImport, recordOf('second.csv')),
    );

    expect(first.fileName).toBe('first.csv');
    expect(second).toBeInstanceOf(WidgetImport);
    expect(second.fileName).toBe('first.csv');
    expect(fake.read('widget-import')).toEqual([
      expect.objectContaining({ id: 'imp-1', fileName: 'first.csv' }),
    ]);
  });
});
