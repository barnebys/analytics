import { BigQuery } from '@google-cloud/bigquery';

import { ADVENT_SCHEMA, ADVENT_TABLE, ADVENT_TEST_SCHEMA, ADVENT_TEST_TABLE } from '../advent.js';

const { BIGQUERY_DATASET_ID } = process.env;

const bigquery = new BigQuery({
  credentials: {
    client_email: process.env.GCP_CLIENT_EMAIL,
    private_key: process.env.GCP_CLIENT_PRIVATE_KEY,
  },
  projectId: process.env.GCP_PROJECT_ID,
});

/**
 * Stream rows into `advent_calendar_events`, or `advent_calendar_events_test` for test
 * events; each table is created on its first insert.
 */
export function insertAdventRows(rows, timestamp, { test = false } = {}) {
  return bigquery
    .dataset(BIGQUERY_DATASET_ID)
    .table(test ? ADVENT_TEST_TABLE : ADVENT_TABLE)
    .insert(
      rows.map((row) => ({ ...row, timestamp: BigQuery.datetime(timestamp) })),
      { autoCreate: true, schema: test ? ADVENT_TEST_SCHEMA : ADVENT_SCHEMA }
    );
}

/** The latest test events, newest first (streamed rows are queryable straight away). */
export async function latestTestEvents(limit) {
  try {
    const [rows] = await bigquery.query({
      query: `SELECT * FROM \`${BIGQUERY_DATASET_ID}.${ADVENT_TEST_TABLE}\` ORDER BY timestamp DESC LIMIT @limit`,
      params: { limit },
    });
    return rows.map((row) => ({ ...row, timestamp: row.timestamp && row.timestamp.value }));
  } catch (err) {
    // No test event has been stored yet, so the table doesn't exist.
    if (err && err.code === 404) return [];
    throw err;
  }
}
