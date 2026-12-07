/**
 * A fake of the mongodb driver, not of the repository port.
 *
 * It sits one level *below* `makeMongoRepository`, so the adapter's own code —
 * the filter translation, the projection, the upsert rule, the error mapping —
 * actually runs and is measured by coverage. A fake at the port level would
 * skip all of it.
 *
 * Only the surface the adapter uses is implemented; anything else is a
 * deliberate `TypeError` rather than a silent no-op.
 */

/** The subset of a Mongo query document the adapter produces. */
type QueryDocument = Record<string, unknown>;
type Document = Record<string, unknown>;

const isPlainObject = (value: unknown): value is Document =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const compare = (left: unknown, right: unknown): number => {
  if (left == null && right == null) return 0;
  if (left == null) return -1;
  if (right == null) return 1;
  if (typeof left === 'number' && typeof right === 'number')
    return left - right;
  if (left instanceof Date && right instanceof Date) {
    return left.getTime() - right.getTime();
  }
  return String(left).localeCompare(String(right));
};

/** Evaluates one `{ $op: value }` condition against a document field. */
const matchesCondition = (actual: unknown, condition: unknown): boolean => {
  if (!isPlainObject(condition)) {
    return actual === condition;
  }

  return Object.entries(condition).every(([operator, operand]) => {
    switch (operator) {
      case '$eq':
        return actual === operand;
      case '$ne':
        return actual !== operand;
      case '$gt':
        return compare(actual, operand) > 0;
      case '$gte':
        return compare(actual, operand) >= 0;
      case '$lt':
        return compare(actual, operand) < 0;
      case '$lte':
        return compare(actual, operand) <= 0;
      case '$in':
        return (operand as unknown[]).includes(actual);
      // Absence, not falsiness. A settlement ledger keys "unpaid" on a `runId`
      // that is not there at all, and `undefined` is what a document without
      // the field reads as — so `{ $exists: false }` must be a different test
      // from `{ $eq: undefined }` would be if the serializer ever wrote one.
      case '$exists':
        return (actual !== undefined) === (operand as boolean);
      case '$nin':
        return !(operand as unknown[]).includes(actual);
      case '$not':
        return !matchesCondition(actual, operand);
      case '$regex':
        return new RegExp(
          operand as string,
          (condition['$options'] as string) ?? '',
        ).test(String(actual));
      case '$options':
        // Handled together with `$regex`.
        return true;
      default:
        throw new TypeError(`fake mongo: unsupported operator "${operator}"`);
    }
  });
};

/**
 * Evaluates one node of an aggregation expression — the `$expr` half of a
 * query, which is a different language from the operators above: it compares
 * two *fields of the same document* rather than a field against a constant.
 *
 * Only the shape a conditional stock write sends is implemented — a
 * `$subtract` of two field paths compared with `$gte` — and anything else is a
 * `TypeError`. That is the same rule the rest of this file follows: a fake that
 * quietly evaluated an expression it does not understand would answer `true`
 * for a document the real server would have refused, which turns an
 * oversell-prevention test into a test that asserts nothing.
 */
const evaluateExpression = (doc: Document, node: unknown): unknown => {
  if (typeof node === 'string' && node.startsWith('$')) {
    return doc[node.slice(1)];
  }
  if (!isPlainObject(node)) {
    return node;
  }

  const entries = Object.entries(node);
  if (entries.length !== 1) {
    throw new TypeError(
      `fake mongo: $expr node must have exactly one operator, got ${entries.length}`,
    );
  }
  const [operator, operand] = entries[0];
  // A relevance score (ADR 0033): a regex test on a field, as `$regexMatch`
  // takes it — an object, not a list of operands.
  if (operator === '$regexMatch') {
    const { input, regex, options } = operand as {
      readonly input: unknown;
      readonly regex: string;
      readonly options?: string;
    };
    const value = evaluateExpression(doc, input);
    return (
      typeof value === 'string' && new RegExp(regex, options ?? '').test(value)
    );
  }
  const operands = (operand as unknown[]).map(child =>
    evaluateExpression(doc, child),
  );

  switch (operator) {
    case '$subtract':
      return (operands[0] as number) - (operands[1] as number);
    case '$add':
      return (operands as number[]).reduce((sum, value) => sum + value, 0);
    case '$cond':
      return operands[0] === true ? operands[1] : operands[2];
    case '$gte':
      return compare(operands[0], operands[1]) >= 0;
    case '$gt':
      return compare(operands[0], operands[1]) > 0;
    case '$lte':
      return compare(operands[0], operands[1]) <= 0;
    case '$lt':
      return compare(operands[0], operands[1]) < 0;
    case '$eq':
      return operands[0] === operands[1];
    default:
      throw new TypeError(
        `fake mongo: unsupported $expr operator "${operator}"`,
      );
  }
};

/**
 * Every value a field path names, the way the server reads one.
 *
 * A dotted path descends, and **an array on the way down is walked
 * element-wise** — which is what makes `{'items.vendorId': x}` match an order
 * with a line for that vendor rather than nothing at all. Without it a query
 * into an embedded collection silently answers empty here while working against
 * a real server, which is worse than an unsupported-operator throw: the spec
 * passes and asserts the opposite of what it claims.
 *
 * The array itself is kept as a candidate beside its elements, because the
 * server matches both — `{ tags: 'a' }` matches `{ tags: ['a'] }` and
 * `{ tags: 'a' }` alike.
 */
const valuesAt = (doc: Document, field: string): unknown[] => {
  let current: unknown[] = [doc];
  for (const segment of field.split('.')) {
    const next: unknown[] = [];
    for (const value of current) {
      const container = Array.isArray(value) ? value : [value];
      for (const element of container) {
        if (isPlainObject(element)) {
          next.push(element[segment]);
        }
      }
    }
    current = next;
  }
  return current.flatMap(value =>
    Array.isArray(value) ? [value, ...value] : [value],
  );
};

/** Operators that exclude a document when a single value matches them. */
const NEGATIVE_OPERATORS = new Set(['$ne', '$nin', '$not']);

const isNegativeCondition = (condition: unknown): boolean =>
  isPlainObject(condition) &&
  Object.keys(condition).some(operator => NEGATIVE_OPERATORS.has(operator));

const matches = (doc: Document, query: QueryDocument): boolean =>
  Object.entries(query).every(([field, condition]) => {
    if (field === '$and') {
      return (condition as QueryDocument[]).every(child => matches(doc, child));
    }
    if (field === '$or') {
      return (condition as QueryDocument[]).some(child => matches(doc, child));
    }
    if (field === '$expr') {
      return evaluateExpression(doc, condition) === true;
    }
    const candidates = valuesAt(doc, field);
    if (candidates.length === 0) {
      return matchesCondition(undefined, condition);
    }
    // A positive condition matches when **any** value at the path satisfies it;
    // a negative one only when **every** value does. That asymmetry is the
    // server's: `{ 'items.vendorId': { $ne: 'a' } }` must exclude an order that
    // has a line for `a`, not include it because some other line differs.
    return isNegativeCondition(condition)
      ? candidates.every(value => matchesCondition(value, condition))
      : candidates.some(value => matchesCondition(value, condition));
  });

/** A `$field` reference to a top-level field, the only one the stages take. */
const fieldOf = (reference: unknown, stage: string): string => {
  if (
    typeof reference !== 'string' ||
    !reference.startsWith('$') ||
    reference.includes('.')
  ) {
    throw new TypeError(
      `fake mongo: ${stage} takes a top-level "$field", got ${JSON.stringify(reference)}`,
    );
  }
  return reference.slice(1);
};

/**
 * `$unwind` without `preserveNullAndEmptyArrays`: an array becomes one
 * document per element, a missing, `null` or empty one drops the document, and
 * any other value passes through as it is.
 */
const unwind = (docs: Document[], spec: unknown): Document[] => {
  const options = isPlainObject(spec) ? spec : { path: spec };
  if (options['preserveNullAndEmptyArrays'] === true) {
    throw new TypeError('fake mongo: $unwind cannot preserve nulls');
  }
  const field = fieldOf(options['path'], '$unwind');
  return docs.flatMap(doc => {
    const value = doc[field];
    if (value == null) return [];
    if (!Array.isArray(value)) return [doc];
    return value.map(element => ({ ...doc, [field]: element }));
  });
};

/**
 * `$group` by one field with one `$sum`: of `1`, which counts, or of a field
 * (`'$qty'`), which totals it — a missing or non-numeric value adds nothing. A
 * missing key is `null`.
 */
const group = (docs: Document[], spec: unknown): Document[] => {
  const { _id: key, ...accumulators } = isPlainObject(spec) ? spec : {};
  const field = fieldOf(key, '$group');
  const entries = Object.entries(accumulators);
  const sum =
    entries.length === 1 && isPlainObject(entries[0][1])
      ? entries[0][1]['$sum']
      : undefined;
  if (sum !== 1 && (typeof sum !== 'string' || !sum.startsWith('$'))) {
    throw new TypeError(
      "fake mongo: $group supports one accumulator, { $sum: 1 } or { $sum: '$field' }",
    );
  }
  const summed = sum === 1 ? undefined : fieldOf(sum, '$sum');
  const [counted] = entries[0] as [string, unknown];
  const tally = new Map<unknown, number>();
  for (const doc of docs) {
    const value = doc[field] ?? null;
    const term = summed === undefined ? 1 : doc[summed];
    tally.set(
      value,
      (tally.get(value) ?? 0) + (typeof term === 'number' ? term : 0),
    );
  }
  return Array.from(tally, ([id, count]) => ({ _id: id, [counted]: count }));
};

/**
 * Documents in a `{ field: 1 | -1 }` order, the first key deciding, as the
 * server sorts a `find` and a `$sort` stage alike.
 */
const sortDocuments = (
  docs: Document[],
  sortSpec: Record<string, number>,
): Document[] =>
  Object.entries(sortSpec).reduceRight(
    (items, [field, direction]) =>
      [...items].sort(
        (left, right) =>
          // A dotted field sorts by the value it names, as the server does —
          // one locale of a localized member, say.
          compare(valuesAt(left, field)[0], valuesAt(right, field)[0]) *
          direction,
      ),
    docs,
  );

const runPipeline = (docs: Document[], pipeline: Document[]): Document[] =>
  pipeline.reduce<Document[]>((current, stage) => {
    const entries = Object.entries(stage);
    if (entries.length !== 1) {
      throw new TypeError('fake mongo: a stage has exactly one operator');
    }
    const [operator, spec] = entries[0];
    switch (operator) {
      case '$match':
        return current.filter(doc => matches(doc, spec as QueryDocument));
      case '$unwind':
        return unwind(current, spec);
      case '$group':
        return group(current, spec);
      // The stages a relevance load sends (ADR 0033): a computed field, the
      // order by it, the page, and the field dropped again.
      case '$addFields':
        return current.map(doc => ({
          ...doc,
          ...Object.fromEntries(
            Object.entries(spec as Document).map(([field, expression]) => [
              field,
              evaluateExpression(doc, expression),
            ]),
          ),
        }));
      case '$sort':
        return sortDocuments(current, spec as Record<string, number>);
      case '$skip':
        return current.slice(spec as number);
      case '$limit':
        return current.slice(0, spec as number);
      case '$project':
        return current.map(doc => {
          const kept = { ...doc };
          for (const [field, include] of Object.entries(spec as Document)) {
            if (include !== 0) {
              throw new TypeError(
                'fake mongo: $project supports exclusion only',
              );
            }
            delete kept[field];
          }
          return kept;
        });
      case '$facet':
        return [
          Object.fromEntries(
            Object.entries(spec as Record<string, Document[]>).map(
              ([output, branch]) => [output, runPipeline(current, branch)],
            ),
          ),
        ];
      default:
        throw new TypeError(`fake mongo: unsupported stage "${operator}"`);
    }
  }, docs);

/**
 * The error a real server raises when a write violates a unique index.
 *
 * The `code` matters and the message does not: callers recognise a duplicate
 * key by `error.code === 11000` (or the same code inside `writeErrors`), and a
 * fake that threw a plain `Error` would send a retry path that exists precisely
 * for this case down the "unexpected failure" branch instead.
 */
class FakeDuplicateKeyError extends Error {
  readonly code = 11000;
  /** The index's fields, as the server names them, so a caller can tell which index refused. */
  readonly keyPattern: Document;

  constructor(collection: string, key: Document) {
    super(
      `fake mongo: E11000 duplicate key error collection: ${collection} dup key: ${JSON.stringify(key)}`,
    );
    this.name = 'MongoServerError';
    this.keyPattern = Object.fromEntries(
      Object.keys(key).map(field => [field, 1]),
    );
  }
}

export interface FakeMongoCollection {
  /** The documents currently stored, as the driver would return them. */
  readonly documents: Document[];
}

export interface FakeMongoDb {
  /** Replaces a collection's contents. */
  seed(collection: string, documents: Document[]): void;
  /** Reads a collection's current contents. */
  read(collection: string): Document[];
  /**
   * Makes every subsequent driver call reject with `error`, so the adapter's
   * `Unavailable` mapping is reachable. Pass `undefined` to restore.
   */
  failWith(error: unknown): void;
  /**
   * Makes only `operation` reject, leaving the rest working — the way a read
   * that succeeds and a count that then fails reaches a distinct error branch.
   */
  failOn(operation: string, error: unknown): void;
  /**
   * Makes only the **next** `operation` reject, then work again — the shape of
   * a transient conflict, which a caller is expected to retry through.
   */
  failOnce(operation: string, error: unknown): void;
  /** Every operation performed, for assertions about what the adapter did. */
  readonly operations: ReadonlyArray<{ collection: string; op: string }>;
  /**
   * Opens a session whose `withTransaction` rolls the whole store back when its
   * body throws. What a service hands to `client.startSession()`; see the
   * implementation for why it is atomicity and not isolation.
   */
  startSession(): {
    withTransaction(body: () => Promise<unknown>): Promise<unknown>;
    /**
     * The explicit form of the same transaction: `startTransaction` takes the
     * snapshot, `abortTransaction` restores it and `commitTransaction` drops
     * it. `commitTransaction` honours `failOn`/`failOnce`, and a commit that
     * fails leaves the transaction open, as an unknown commit result does.
     */
    startTransaction(): void;
    commitTransaction(): Promise<void>;
    abortTransaction(): Promise<void>;
    inTransaction(): boolean;
    endSession(): Promise<void>;
    readonly hasEnded: boolean;
  };
  /** The object to hand to `makeMongoRepository` in place of a real `Db`. */
  readonly db: unknown;
}

/**
 * Builds an in-memory stand-in for a mongodb `Db`.
 *
 * `db` is typed `unknown` on purpose: casting it at the call site keeps this
 * package free of a hard dependency on the `mongodb` types while remaining
 * honest that it is not a real driver.
 */
export const makeFakeMongoDb = (
  seed: Record<string, Document[]> = {},
): FakeMongoDb => {
  const collections = new Map<string, Document[]>(
    Object.entries(seed).map(([name, docs]) => [
      name,
      docs.map(d => ({ ...d })),
    ]),
  );
  const operations: Array<{ collection: string; op: string }> = [];
  let failure: unknown;
  const failuresByOperation = new Map<string, unknown>();
  const onceFailures = new Map<string, unknown>();

  /** The failure `op` should reject with now, consuming a one-shot one. */
  const failureFor = (op: string): unknown => {
    if (onceFailures.has(op)) {
      const once = onceFailures.get(op);
      onceFailures.delete(op);
      return once;
    }
    return failuresByOperation.get(op) ?? failure;
  };

  const documentsOf = (name: string): Document[] => {
    if (!collections.has(name)) collections.set(name, []);
    return collections.get(name) as Document[];
  };

  /**
   * The unique indexes `createIndex` has been asked for, per collection, as the
   * field lists they key on.
   *
   * Recording them is not bookkeeping: `updateOne` with `upsert` is atomic per
   * *document*, so two concurrent upserts for the same key each fail to see the
   * other's uncommitted insert and each create a row. The index is what makes
   * the fold singular, and a fake that accepted `createIndex` as a no-op would
   * report a service as covered while the property the index exists for went
   * untested.
   */
  const uniqueIndexes = new Map<string, string[][]>();

  const uniqueIndexesOf = (name: string): string[][] =>
    uniqueIndexes.get(name) ?? [];

  /**
   * Refuses `candidate` if it would duplicate an existing document under one of
   * the collection's unique indexes.
   *
   * `ignored` is the document being replaced by an update, which must not count
   * as its own duplicate. A key whose value is `undefined` on the candidate is
   * skipped, as is `null`: a unique member is indexed **partially**, over the
   * documents that hold a value (ADR 0034), so an absent value never collides —
   * which is what every unique index in this repo asks for.
   */
  const assertUnique = (
    name: string,
    candidate: Document,
    ignored?: Document,
  ): void => {
    for (const fields of uniqueIndexesOf(name)) {
      if (fields.some(field => candidate[field] == null)) continue;
      const clash = documentsOf(name).find(
        doc =>
          doc !== ignored &&
          fields.every(field => doc[field] === candidate[field]),
      );
      if (clash !== undefined) {
        throw new FakeDuplicateKeyError(
          name,
          Object.fromEntries(fields.map(field => [field, candidate[field]])),
        );
      }
    }
  };

  const record = <TValue>(name: string, op: string, produce: () => TValue) => {
    operations.push({ collection: name, op });
    const rejection = failureFor(op);
    if (rejection !== undefined) return Promise.reject(rejection);
    // `try`/`catch` rather than `Promise.resolve(produce())`: a real driver
    // returns a promise and *rejects*, so a fake that threw synchronously would
    // need different handling at every call site than the thing it stands in for.
    try {
      return Promise.resolve(produce());
    } catch (error) {
      return Promise.reject(error);
    }
  };

  /** Applies `{ projection: { _id: 0 } }`, the only projection the adapter uses. */
  const project = (doc: Document, options?: { projection?: Document }) => {
    const copy = { ...doc };
    if (options?.projection && options.projection['_id'] === 0) {
      delete copy['_id'];
    }
    return copy;
  };

  const collection = (name: string) => ({
    find: (query: QueryDocument = {}, options?: { projection?: Document }) => {
      let sortSpec: Record<string, 1 | -1> = {};
      let skipCount = 0;
      let limitCount = Infinity;

      const cursor = {
        sort(spec: Record<string, 1 | -1>) {
          sortSpec = spec;
          return cursor;
        },
        skip(count: number) {
          skipCount = count;
          return cursor;
        },
        limit(count: number) {
          limitCount = count;
          return cursor;
        },
        toArray: () =>
          record(name, 'find', () => {
            const matched = documentsOf(name).filter(doc =>
              matches(doc, query),
            );
            const sorted = sortDocuments(matched, sortSpec);
            return sorted
              .slice(skipCount, skipCount + limitCount)
              .map(doc => project(doc, options));
          }),
      };
      return cursor;
    },

    /**
     * The four stages a facet count sends — `$facet`, `$match`, `$unwind` and
     * a `$group` counting with `{ $sum: 1 }` — and nothing else: an unknown
     * stage, or a stage in a shape not listed here, is a `TypeError` rather
     * than a pass-through, for the reason `$expr` above gives.
     */
    aggregate: (pipeline: Document[]) => ({
      toArray: () =>
        record(name, 'aggregate', () =>
          runPipeline(documentsOf(name), pipeline),
        ),
    }),

    findOne: (query: QueryDocument, options?: { projection?: Document }) =>
      record(name, 'findOne', () => {
        const found = documentsOf(name).find(doc => matches(doc, query));
        return found === undefined ? null : project(found, options);
      }),

    countDocuments: (query: QueryDocument = {}) =>
      record(
        name,
        'countDocuments',
        () => documentsOf(name).filter(doc => matches(doc, query)).length,
      ),

    // Used by the services' own seeding, which the e2e `mock` profile runs for
    // real so both profiles serve the same catalog.
    insertMany: (documents: Document[]) =>
      record(name, 'insertMany', () => {
        const stored = documentsOf(name);
        for (const document of documents) {
          assertUnique(name, document);
          stored.push({ ...document });
        }
        return { insertedCount: documents.length };
      }),

    /**
     * A single insert — how an append-only ledger grows, and how a hold is
     * written beside the counter it moved.
     *
     * The options argument is accepted and ignored except for its `session`,
     * which the transaction wrapper already handles: a caller that passes one
     * is inside `withTransaction`, and this fake's rollback is a snapshot of
     * the whole store rather than anything per-operation.
     */
    insertOne: (document: Document) =>
      record(name, 'insertOne', () => {
        assertUnique(name, document);
        documentsOf(name).push({ ...document });
        return { acknowledged: true, insertedId: document['id'] ?? null };
      }),

    replaceOne: (
      query: QueryDocument,
      replacement: Document,
      options?: { upsert?: boolean },
    ) =>
      record(name, 'replaceOne', () => {
        const documents = documentsOf(name);
        const index = documents.findIndex(doc => matches(doc, query));
        if (index === -1) {
          if (!options?.upsert) return { matchedCount: 0, upsertedCount: 0 };
          // Held to the collection's unique indexes on both branches, as
          // `updateOne` is: an upsert racing another for the same key is
          // exactly what a unique index exists to refuse, and a fake that let
          // this one through would bless the duplicate the server rejects.
          assertUnique(name, replacement);
          documents.push({ ...replacement });
          return { matchedCount: 0, upsertedCount: 1 };
        }
        assertUnique(name, replacement, documents[index]);
        documents[index] = { ...replacement };
        return { matchedCount: 1, upsertedCount: 0 };
      }),

    /**
     * Partial update. `$set`, `$unset`, `$addToSet`, `$inc` and `$setOnInsert`
     * are implemented — the operators the adapters, the outbox and the stock
     * ledger use — and **anything else throws**, because a fake that silently
     * accepted `$rename` without applying it would let a spec pass on an update
     * that never happened.
     *
     * `$unset` removes the field whatever value it is given, as the server
     * does; it is how the outbox clears a quarantined entry's failure note when
     * it puts the entry back in the queue.
     *
     * `$addToSet` is what links an identifier onto `user-identity.identifiers`
     * without duplicating it on a repair run; supporting it here rather than
     * ignoring it is the difference between the e2e proving the link and merely
     * not noticing its absence.
     *
     * `$inc` with `upsert` is how a quantity moves. It matters that it is a
     * real increment and not a read-modify-write even here: the whole rule it
     * implements is that an absolute-value write loses updates, so a fake that
     * computed the new total from a value it had already read would model the
     * bug rather than the fix.
     *
     * `$push` appends, and a `$set` key of the form `field.$[name].member`
     * applies to every element of `field` that `options.arrayFilters` selects —
     * the pair a saga store records an outcome with and later flags one
     * compensated. Both are what keep an array update from being a
     * read-modify-write, which is the point of using them.
     */
    updateOne: (
      query: QueryDocument,
      update: {
        $set?: Document;
        $unset?: Document;
        $addToSet?: Document;
        $inc?: Document;
        $setOnInsert?: Document;
        $push?: Document;
      },
      options?: { upsert?: boolean; arrayFilters?: readonly Document[] },
    ) =>
      record(name, 'updateOne', () => {
        const supported = [
          '$set',
          '$unset',
          '$addToSet',
          '$inc',
          '$setOnInsert',
          '$push',
        ];
        const unsupported = Object.keys(update).filter(
          operator => !supported.includes(operator),
        );
        if (unsupported.length > 0) {
          throw new Error(
            `fake-mongo: updateOne does not implement ${unsupported.join(', ')}`,
          );
        }

        // A real server rejects an update whose operators both name one field,
        // and the message is the one this repro'd against: `$setOnInsert` that
        // also named a field `$inc` touches. Reproducing the refusal is what
        // keeps the fake from blessing an update Mongo would refuse.
        const conflicting = Object.keys(update.$setOnInsert ?? {}).filter(
          field => field in (update.$inc ?? {}) || field in (update.$set ?? {}),
        );
        if (conflicting.length > 0) {
          throw new Error(
            `fake-mongo: updateOne has conflicting paths in $setOnInsert and $inc/$set: ${conflicting.join(', ')}`,
          );
        }
        // The same refusal for a field both written and removed.
        const unsetConflicts = Object.keys(update.$unset ?? {}).filter(
          field => field in (update.$set ?? {}) || field in (update.$inc ?? {}),
        );
        if (unsetConflicts.length > 0) {
          throw new Error(
            `fake-mongo: updateOne has conflicting paths in $unset and $inc/$set: ${unsetConflicts.join(', ')}`,
          );
        }

        /** `$set`, `$addToSet`, `$inc` and `$push`, which apply on both branches. */
        const applyOperators = (base: Document): Document => {
          const plain = Object.entries(update.$set ?? {}).filter(
            ([field]) => !field.includes('.$['),
          );
          const updated = { ...base, ...Object.fromEntries(plain) };
          for (const [path, value] of Object.entries(update.$set ?? {})) {
            const filtered = /^([^.]+)\.\$\[([^\]]+)\]\.(.+)$/.exec(path);
            if (filtered === null) continue;
            const [, field, identifier, member] = filtered as unknown as [
              string,
              string,
              string,
              string,
            ];
            // The server refuses a filtered position with no filter naming it.
            const conditions = (options?.arrayFilters ?? []).flatMap(filter =>
              Object.entries(filter)
                .filter(([key]) => key.startsWith(`${identifier}.`))
                .map(
                  ([key, condition]) =>
                    [key.slice(identifier.length + 1), condition] as const,
                ),
            );
            if (conditions.length === 0) {
              throw new Error(
                `fake-mongo: no array filter found for identifier ${identifier}`,
              );
            }
            const current = updated[field];
            updated[field] = (Array.isArray(current) ? current : []).map(
              element =>
                isPlainObject(element) &&
                conditions.every(([key, condition]) =>
                  matchesCondition(element[key], condition),
                )
                  ? { ...element, [member]: value }
                  : element,
            );
          }
          for (const [field, value] of Object.entries(update.$push ?? {})) {
            const current = updated[field];
            updated[field] = [
              ...(Array.isArray(current) ? current : []),
              value,
            ];
          }
          for (const [field, value] of Object.entries(update.$addToSet ?? {})) {
            const current = updated[field];
            const array = Array.isArray(current) ? current : [];
            if (!array.includes(value)) {
              updated[field] = [...array, value];
            }
          }
          for (const [field, delta] of Object.entries(update.$inc ?? {})) {
            // An absent field is created at the increment's value, which is
            // exactly why `$setOnInsert` must not also name it.
            const current = updated[field];
            updated[field] =
              (typeof current === 'number' ? current : 0) + (delta as number);
          }
          for (const field of Object.keys(update.$unset ?? {})) {
            delete updated[field];
          }
          return updated;
        };

        const documents = documentsOf(name);
        const index = documents.findIndex(doc => matches(doc, query));

        if (index === -1) {
          if (options?.upsert !== true) {
            return { matchedCount: 0, modifiedCount: 0, upsertedCount: 0 };
          }
          // The upserted document starts from the query's *equality* fields,
          // the way a real server seeds one — an operator condition contributes
          // nothing, which is why a `$expr`-guarded upsert would insert a row
          // missing the very field it filtered on.
          const seedFields = Object.fromEntries(
            Object.entries(query).filter(
              ([field, condition]) =>
                !field.startsWith('$') && !isPlainObject(condition),
            ),
          );
          const inserted = applyOperators({
            ...seedFields,
            ...(update.$setOnInsert ?? {}),
          });
          assertUnique(name, inserted);
          documents.push(inserted);
          return { matchedCount: 0, modifiedCount: 0, upsertedCount: 1 };
        }

        const updated = applyOperators(documents[index]);
        assertUnique(name, updated, documents[index]);
        documents[index] = updated;
        return { matchedCount: 1, modifiedCount: 1, upsertedCount: 0 };
      }),

    /**
     * `$set` across every matching document, and the count of what changed.
     *
     * ⚠️ **The count is what a caller branches on.** A settlement run claims its
     * ledger lines with this and reads `modifiedCount === 0` as "another replica
     * took them all" — so a fake returning a fixed `1`, or the match count
     * rather than the modified count, would make the losing replica behave like
     * the winning one and the conditional claim would test nothing.
     *
     * `$set` only. Anything else throws, for the reason `updateOne` gives:
     * silently accepting an operator it does not apply lets a spec pass on an
     * update that never happened.
     */
    updateMany: (query: QueryDocument, update: { $set?: Document }) =>
      record(name, 'updateMany', () => {
        const unsupported = Object.keys(update).filter(
          operator => operator !== '$set',
        );
        if (unsupported.length > 0) {
          throw new Error(
            `fake-mongo: updateMany does not implement ${unsupported.join(', ')}`,
          );
        }

        const documents = documentsOf(name);
        let modifiedCount = 0;
        documents.forEach((doc, index) => {
          if (!matches(doc, query)) return;
          const updated = { ...doc, ...(update.$set ?? {}) };
          assertUnique(name, updated, doc);
          documents[index] = updated;
          modifiedCount += 1;
        });
        return { matchedCount: modifiedCount, modifiedCount };
      }),

    /**
     * Update one document and hand back the result, upserting when asked.
     *
     * ⚠️ **`returnDocument: 'after'` is the only mode implemented, and the
     * default here is `'after'` rather than the driver's `'before'`** — because
     * the callers that need this primitive at all need the merged document. A
     * two-message join upserts its own half and then asks "is the pair complete
     * now?", which is a question only the *after* state answers. `'before'`
     * throws rather than quietly returning the wrong half.
     *
     * Implemented over {@link updateOne} so the upsert seeding rule, the
     * conflicting-path refusal and the unique-index enforcement are the same
     * ones, rather than a second copy that could drift from them.
     */
    findOneAndUpdate: (
      query: QueryDocument,
      update: {
        $set?: Document;
        $unset?: Document;
        $addToSet?: Document;
        $inc?: Document;
        $setOnInsert?: Document;
        $push?: Document;
      },
      options?: { upsert?: boolean; returnDocument?: 'before' | 'after' },
    ) =>
      record(name, 'findOneAndUpdate', async () => {
        if (options?.returnDocument === 'before') {
          throw new Error(
            'fake-mongo: findOneAndUpdate only implements returnDocument: "after"',
          );
        }
        // Where the document is *before* the write, because afterwards the
        // query may no longer find it: an upsert's operator conditions need not
        // hold of the row it just inserted — `{ folded: { $exists: false } }`
        // matches nothing once `folded` has been set. `documentsOf` hands back
        // the live array, which `updateOne` mutates in place or pushes onto, so
        // the position is enough to identify it either way.
        const documents = documentsOf(name);
        const index = documents.findIndex(doc => matches(doc, query));

        const result = await collection(name).updateOne(query, update, {
          upsert: options?.upsert === true,
        });
        if (result.matchedCount === 0 && result.upsertedCount === 0) {
          return null;
        }

        return index === -1
          ? documents[documents.length - 1]
          : documents[index];
      }),

    deleteOne: (query: QueryDocument) =>
      record(name, 'deleteOne', () => {
        const documents = documentsOf(name);
        const index = documents.findIndex(doc => matches(doc, query));
        if (index === -1) return { deletedCount: 0 };
        documents.splice(index, 1);
        return { deletedCount: 1 };
      }),

    /**
     * Declares an index, and **enforces it when it is unique**.
     *
     * Idempotent, like the real one: a service that ensures its index per
     * request rather than at boot — because a tenant database only appears on
     * first write — calls this on every write.
     */
    createIndex: (spec: Document, options?: Document) =>
      record(name, 'createIndex', () => {
        if (options?.['unique'] === true) {
          const fields = Object.keys(spec);
          const existing = uniqueIndexes.get(name) ?? [];
          const already = existing.some(
            candidate =>
              candidate.length === fields.length &&
              candidate.every((field, at) => field === fields[at]),
          );
          if (!already) {
            uniqueIndexes.set(name, [...existing, fields]);
          }
        }
        return { spec, options };
      }),
  });

  /**
   * A session whose `withTransaction` really rolls back.
   *
   * ⚠️ **It is atomicity, not isolation, and the difference decides where a
   * test may live.** The store is a single-threaded object graph, so nothing
   * runs concurrently with the body and a "race" here resolves in the order it
   * was written: a concurrency property — two writers contending for the last
   * unit — is green under this fake no matter what the code does, and belongs
   * in a `*.live.spec.ts` against real Mongo.
   *
   * What it *does* model is the abort path, which is worth having: a body that
   * throws leaves the store exactly as it found it, so a conditional write that
   * moves a counter and then fails to write its row cannot leave the counter
   * moved. That is a real bug shape, and one a fake without rollback would hide
   * by committing half of it.
   */
  const snapshotOf = () =>
    new Map(
      [...collections].map(([name, docs]) => [
        name,
        docs.map(doc => ({ ...doc })),
      ]),
    );
  const restore = (snapshot: Map<string, Document[]>) => {
    collections.clear();
    for (const [name, docs] of snapshot) collections.set(name, docs);
  };

  const startSession = () => {
    let open = true;
    let pending: Map<string, Document[]> | undefined;
    const noTransaction = () =>
      Promise.reject(new Error('fake-mongo: no transaction in progress'));
    return {
      startTransaction: () => {
        if (pending !== undefined) {
          throw new Error('fake-mongo: a transaction is already in progress');
        }
        pending = snapshotOf();
      },
      commitTransaction: () => {
        if (pending === undefined) return noTransaction();
        operations.push({ collection: '', op: 'commitTransaction' });
        const rejection = failureFor('commitTransaction');
        if (rejection !== undefined) return Promise.reject(rejection);
        pending = undefined;
        return Promise.resolve();
      },
      abortTransaction: () => {
        if (pending === undefined) return noTransaction();
        restore(pending);
        pending = undefined;
        return Promise.resolve();
      },
      inTransaction: () => pending !== undefined,
      withTransaction: async (body: () => Promise<unknown>) => {
        const snapshot = snapshotOf();
        try {
          return await body();
        } catch (error) {
          restore(snapshot);
          throw error;
        }
      },
      endSession: () => {
        open = false;
        return Promise.resolve();
      },
      get hasEnded() {
        return !open;
      },
    };
  };

  return {
    seed: (name, documents) => {
      collections.set(
        name,
        documents.map(doc => ({ ...doc })),
      );
    },
    read: name => documentsOf(name).map(doc => ({ ...doc })),
    failWith: error => {
      failure = error;
    },
    failOn: (operation, error) => {
      failuresByOperation.set(operation, error);
    },
    failOnce: (operation, error) => {
      onceFailures.set(operation, error);
    },
    get operations() {
      return operations;
    },
    startSession,
    db: { collection },
  };
};
