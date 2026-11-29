import { BigQuery } from '@google-cloud/bigquery';

import { ADVENT_SCHEMA, ADVENT_TABLE } from '../advent.js';

const { BIGQUERY_DATASET_ID } = process.env;

const bigquery = new BigQuery({
  credentials: {
    client_email: process.env.GCP_CLIENT_EMAIL,
    private_key: process.env.GCP_CLIENT_PRIVATE_KEY,
  },
  projectId: process.env.GCP_PROJECT_ID,
});

/** Stream rows into `advent_calendar_events`; the table is created on the first insert. */
export function insertAdventRows(rows, timestamp) {
  return bigquery
    .dataset(BIGQUERY_DATASET_ID)
    .table(ADVENT_TABLE)
    .insert(
      rows.map((row) => ({ ...row, timestamp: BigQuery.datetime(timestamp) })),
      { autoCreate: true, schema: ADVENT_SCHEMA }
    );
}
