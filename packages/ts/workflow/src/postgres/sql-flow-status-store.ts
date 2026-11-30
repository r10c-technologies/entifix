import { translateSqlError } from '@entifix/sql';
import type { FlowState } from '@entifix/transactions';
import { Effect, Layer, Option } from 'effect';
import { SqlClient } from 'effect/sql';

import {
  type FlowRecord,
  type FlowStatusStore,
  FlowStatusStoreTag,
  isTerminalFlowState,
} from '../status/flow-status-store.js';

// A type alias, not an interface: a row must be assignable to the record a
// driver hands back, and an interface has no index signature.
type FlowStatusRow = {
  readonly flow_id: string;
  readonly execution_id: string;
  readonly state: FlowState;
  readonly step: string | null;
  readonly waiting_for: string | null;
  readonly correlation: string | null;
  /** The parked wait's outcomes, as a JSON array. */
  readonly accepts: string | null;
};

const acceptsOf = (text: string): readonly string[] => {
  const parsed: unknown = JSON.parse(text);
  return Array.isArray(parsed) ? parsed.map(String) : [];
};

const recordOf = (row: FlowStatusRow): FlowRecord => ({
  flowId: row.flow_id,
  executionId: row.execution_id,
  state: row.state,
  ...(row.step === null ? {} : { step: row.step }),
  ...(row.waiting_for === null ? {} : { waitingFor: row.waiting_for }),
  ...(row.correlation === null ? {} : { correlation: row.correlation }),
  ...(row.accepts === null ? {} : { accepts: acceptsOf(row.accepts) }),
});

const fault = (error: unknown) => translateSqlError(error);

/**
 * The advisory lock the table creation holds, so two replicas booting against
 * one empty database create the table one after the other.
 */
export const FLOW_STATUS_TABLE_LOCK = 'entifix:flow-status-table';

/**
 * Creates the flow status table if it is missing, and adds a column a table
 * created by an earlier release lacks. Idempotent.
 *
 * ⚠️ **Serialized, because `IF NOT EXISTS` is not.** Every replica builds this
 * layer at boot — a service's HTTP process and its runner among them — and two
 * sessions can both see the table missing, so the second `CREATE` failed on a
 * catalog index (`23505`, read as `DuplicateKey`) and that replica died. The
 * DDL runs in one transaction behind a transaction-scoped advisory lock, as
 * `ensureSqlTransactionTables` does: the second caller waits for the first to
 * commit, then finds the table there.
 */
export const ensureFlowStatusTable = (sql: SqlClient.SqlClient) =>
  Effect.gen(function* () {
    yield* sql`SELECT pg_advisory_xact_lock(hashtext(${FLOW_STATUS_TABLE_LOCK}))`;
    yield* sql`
      CREATE TABLE IF NOT EXISTS entifix_flow_status (
        flow_id text PRIMARY KEY,
        idempotency_key text NOT NULL UNIQUE,
        execution_id text NOT NULL,
        state text NOT NULL,
        step text,
        waiting_for text,
        correlation text,
        accepts text,
        terminal_at timestamptz,
        purged_at timestamptz
      )`;
    yield* sql`
      ALTER TABLE entifix_flow_status ADD COLUMN IF NOT EXISTS accepts text`;
    yield* sql`
      ALTER TABLE entifix_flow_status
        ADD COLUMN IF NOT EXISTS terminal_at timestamptz`;
    yield* sql`
      ALTER TABLE entifix_flow_status
        ADD COLUMN IF NOT EXISTS purged_at timestamptz`;
    // What the journal purge walks: ended flows whose journal is still held.
    yield* sql`
      CREATE INDEX IF NOT EXISTS entifix_flow_status_terminal_at
        ON entifix_flow_status (terminal_at) WHERE purged_at IS NULL`;
  }).pipe(sql.withTransaction, Effect.mapError(fault));

/**
 * The flow status store over SQL, beside the workflow engine's own tables. A
 * registration inserts under the key or answers the flow already there, in one
 * statement and a read.
 */
export const makeSqlFlowStatusStore = (
  sql: SqlClient.SqlClient,
): FlowStatusStore => ({
  register: (key, record) =>
    Effect.gen(function* () {
      const [inserted] = yield* sql<FlowStatusRow>`
        INSERT INTO entifix_flow_status
          (flow_id, idempotency_key, execution_id, state)
        VALUES (${record.flowId}, ${key}, ${record.executionId}, ${record.state})
        ON CONFLICT DO NOTHING
        RETURNING *`;
      if (inserted !== undefined) return recordOf(inserted);
      const [existing] = yield* sql<FlowStatusRow>`
        SELECT * FROM entifix_flow_status
        WHERE idempotency_key = ${key} OR flow_id = ${record.flowId}`;
      // Gone between the two statements cannot happen: nothing deletes a
      // flow's row — the journal purge empties its payload and keeps it.
      return recordOf(existing as FlowStatusRow);
    }).pipe(Effect.mapError(fault)),

  find: flowId =>
    sql<FlowStatusRow>`
      SELECT * FROM entifix_flow_status WHERE flow_id = ${flowId}`.pipe(
      Effect.map(([row]) =>
        row === undefined ? Option.none() : Option.some(recordOf(row)),
      ),
      Effect.mapError(fault),
    ),

  findByCorrelation: correlation =>
    sql<FlowStatusRow>`
      SELECT * FROM entifix_flow_status
      WHERE correlation = ${correlation}`.pipe(
      Effect.map(([row]) =>
        row === undefined ? Option.none() : Option.some(recordOf(row)),
      ),
      Effect.mapError(fault),
    ),

  update: (flowId, patch) =>
    sql`
      UPDATE entifix_flow_status
      SET state = ${patch.state}, step = ${patch.step ?? null},
          waiting_for = ${patch.waitingFor ?? null},
          correlation = ${patch.correlation ?? null},
          accepts = ${
            patch.accepts === undefined ? null : JSON.stringify(patch.accepts)
          },
          -- When the flow ended, kept from the first terminal write: the
          -- journal purge counts its retention from here.
          terminal_at = CASE WHEN ${isTerminalFlowState(patch.state)}
            THEN COALESCE(terminal_at, now()) END
      WHERE flow_id = ${flowId}`.pipe(Effect.asVoid, Effect.mapError(fault)),

  claimWait: (flowId, token) =>
    sql<{ readonly flow_id: string }>`
      UPDATE entifix_flow_status
      SET state = 'running', step = ${token}, waiting_for = NULL,
          accepts = NULL
      WHERE flow_id = ${flowId} AND state = 'waiting' AND waiting_for = ${token}
      RETURNING flow_id`.pipe(
      Effect.map(rows => rows.length > 0),
      Effect.mapError(fault),
    ),
});

/** The SQL status store, its table ensured as the layer builds. */
export const SqlFlowStatusStoreLayer = Layer.effect(
  FlowStatusStoreTag,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* ensureFlowStatusTable(sql);
    return makeSqlFlowStatusStore(sql);
  }),
);
