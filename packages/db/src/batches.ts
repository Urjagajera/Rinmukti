/**
 * M68: rows saved per statement. Every statement is a trip to the database, so one row at a time makes an owner with
 * many bills wait. A group is sent as one JSON value and read back with jsonb_to_recordset.
 */
const BATCH = 250;

export const batches = <T>(rows: T[]): T[][] =>
  Array.from({ length: Math.ceil(rows.length / BATCH) }, (_, i) => rows.slice(i * BATCH, (i + 1) * BATCH));
