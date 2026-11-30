import { PgClient } from '@effect/sql-pg';
import { Effect, Layer, ManagedRuntime, Redacted } from 'effect';
import { SqlClient } from 'effect/sql';
import { afterAll, describe, expect, it } from 'vitest';

import { ensureFlowStatusTable } from './sql-flow-status-store.js';

/*
 * Every replica of a service running the flow engine builds the status store
 * at boot — the HTTP process and its runner together, after a lab reset.
 * `CREATE TABLE IF NOT EXISTS` is not safe under concurrency in Postgres: both
 * sessions can see the table missing, and the loser fails on a catalog index.
 * The URL is required, so a run without one fails rather than reporting green
 * over nothing.
 */
const url = process.env['ENTIFIX_PG_URL'];
if (url === undefined || url === '')
  throw new Error(
    'ENTIFIX_PG_URL is not set: the workflow suites run against a real Postgres',
  );

const runtime = ManagedRuntime.make(
  PgClient.layer({
    url: Redacted.make(url),
  }) as Layer.Layer<SqlClient.SqlClient>,
);
afterAll(() => runtime.dispose());

describe('ensureFlowStatusTable run by several replicas at once', () => {
  it('creates the table once, and every replica boots', async () => {
    for (let round = 0; round < 5; round += 1) {
      await runtime.runPromise(
        Effect.flatMap(
          SqlClient.SqlClient,
          sql => sql`DROP TABLE IF EXISTS entifix_flow_status`,
        ),
      );

      // Separate pools, as separate processes have: one pool's sessions would
      // queue behind each other and never race.
      const outcomes = await Promise.allSettled(
        Array.from({ length: 4 }, async () => {
          const replica = ManagedRuntime.make(
            PgClient.layer({
              url: Redacted.make(url),
            }) as Layer.Layer<SqlClient.SqlClient>,
          );
          try {
            await replica.runPromise(
              Effect.flatMap(SqlClient.SqlClient, ensureFlowStatusTable),
            );
          } finally {
            await replica.dispose();
          }
        }),
      );

      expect(outcomes.filter(outcome => outcome.status === 'rejected')).toEqual(
        [],
      );
    }
  });
});
