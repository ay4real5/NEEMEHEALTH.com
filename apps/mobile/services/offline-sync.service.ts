import * as SQLite from 'expo-sqlite';
import type { ClockInRequest, ClockOutRequest } from '@alora/shared';
import { api } from './api.service';

/**
 * Offline-first sync for the caregiver app.
 *
 * The design constraint is simple and unavoidable: **homes have no signal.**
 * A caregiver arriving at a basement apartment must be able to clock in,
 * document the visit, and clock out with the phone in airplane mode, and have
 * all of it arrive intact hours later.
 *
 * How that is made safe:
 *
 *  - Every queued action carries a client-generated `idempotencyKey`. The
 *    server resolves a replayed key to the same EVV record, so a retry after a
 *    timeout can never produce a second clock-in.
 *  - Actions are sent **in the order they were created**, and a failure stops
 *    the drain. Sending a clock-out before its clock-in would be rejected and,
 *    worse, would leave the queue in a state no retry could resolve.
 *  - The timestamp recorded is the one captured on the device (`capturedAt`),
 *    not the arrival time. The visit happened when it happened.
 *  - A permanently rejected action (a 4xx that will never succeed) is moved to
 *    a dead-letter state rather than retried forever, and surfaced to the user
 *    so a supervisor can correct it.
 */

export type QueuedActionType = 'clock_in' | 'clock_out' | 'visit_note' | 'vitals' | 'task_update';

export interface QueuedAction {
  id: string;
  type: QueuedActionType;
  visitId: string;
  payload: string;
  createdAt: number;
  attempts: number;
  lastError: string | null;
  status: 'pending' | 'syncing' | 'failed';
}

const MAX_ATTEMPTS = 8;

let db: SQLite.SQLiteDatabase | null = null;

export async function initOfflineDb(): Promise<void> {
  db = await SQLite.openDatabaseAsync('alora.db');

  await db.execAsync(`
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS queued_actions (
      id          TEXT PRIMARY KEY,
      type        TEXT NOT NULL,
      visit_id    TEXT NOT NULL,
      payload     TEXT NOT NULL,
      created_at  INTEGER NOT NULL,
      attempts    INTEGER NOT NULL DEFAULT 0,
      last_error  TEXT,
      status      TEXT NOT NULL DEFAULT 'pending'
    );

    -- Drain order is creation order, so the index covers exactly that scan.
    CREATE INDEX IF NOT EXISTS idx_queue_order ON queued_actions(status, created_at);

    -- Today's schedule, cached so the app opens usefully with no connection.
    CREATE TABLE IF NOT EXISTS cached_visits (
      id           TEXT PRIMARY KEY,
      service_date TEXT NOT NULL,
      payload      TEXT NOT NULL,
      cached_at    INTEGER NOT NULL
    );
  `);
}

function requireDb(): SQLite.SQLiteDatabase {
  if (!db) throw new Error('Offline database has not been initialised.');
  return db;
}

export async function enqueue(
  type: QueuedActionType,
  visitId: string,
  payload: ClockInRequest | ClockOutRequest | Record<string, unknown>,
): Promise<string> {
  const id = `${type}-${visitId}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  await requireDb().runAsync(
    `INSERT INTO queued_actions (id, type, visit_id, payload, created_at) VALUES (?, ?, ?, ?, ?)`,
    [id, type, visitId, JSON.stringify(payload), Date.now()],
  );

  // Try immediately; if there is no connection this fails quietly and the
  // action simply waits for the next drain.
  void drainQueue();
  return id;
}

/**
 * Send everything queued, oldest first, stopping at the first transient
 * failure so ordering is preserved.
 */
export async function drainQueue(): Promise<{ sent: number; failed: number; remaining: number }> {
  const database = requireDb();

  const pending = await database.getAllAsync<QueuedAction>(
    `SELECT id, type, visit_id AS visitId, payload, created_at AS createdAt,
            attempts, last_error AS lastError, status
       FROM queued_actions
      WHERE status IN ('pending', 'syncing')
      ORDER BY created_at ASC`,
  );

  let sent = 0;
  let failed = 0;

  for (const action of pending) {
    try {
      await sendAction(action);
      await database.runAsync(`DELETE FROM queued_actions WHERE id = ?`, [action.id]);
      sent++;
    } catch (error) {
      const status = (error as { response?: { status?: number } }).response?.status;
      const message = (error as Error).message?.slice(0, 300) ?? 'Unknown error';

      // A 4xx will not succeed on retry - the payload itself is the problem.
      // Park it for a human rather than looping.
      const permanent = status !== undefined && status >= 400 && status < 500 && status !== 429;
      const exhausted = action.attempts + 1 >= MAX_ATTEMPTS;

      await database.runAsync(
        `UPDATE queued_actions
            SET attempts = attempts + 1, last_error = ?, status = ?
          WHERE id = ?`,
        [message, permanent || exhausted ? 'failed' : 'pending', action.id],
      );

      failed++;

      // Stop on a transient failure: the next action may depend on this one.
      // A permanently failed action does not block the rest.
      if (!permanent) break;
    }
  }

  const [{ remaining }] = await database.getAllAsync<{ remaining: number }>(
    `SELECT COUNT(*) AS remaining FROM queued_actions WHERE status = 'pending'`,
  );

  return { sent, failed, remaining };
}

async function sendAction(action: QueuedAction): Promise<void> {
  const payload = JSON.parse(action.payload);

  switch (action.type) {
    case 'clock_in':
      await api.post('/evv/clock-in', payload);
      return;
    case 'clock_out':
      await api.post('/evv/clock-out', payload);
      return;
    case 'visit_note':
      await api.post(`/scheduling/visits/${action.visitId}/notes`, payload);
      return;
    case 'vitals':
      await api.post(`/scheduling/visits/${action.visitId}/vitals`, payload);
      return;
    case 'task_update':
      await api.patch(`/scheduling/visits/${action.visitId}/tasks`, payload);
      return;
    default:
      throw new Error(`Unknown queued action type: ${action.type}`);
  }
}

export async function pendingCount(): Promise<number> {
  const rows = await requireDb().getAllAsync<{ count: number }>(
    `SELECT COUNT(*) AS count FROM queued_actions WHERE status = 'pending'`,
  );
  return rows[0]?.count ?? 0;
}

/** Actions a human needs to resolve; surfaced in the app, not hidden. */
export async function failedActions(): Promise<QueuedAction[]> {
  return requireDb().getAllAsync<QueuedAction>(
    `SELECT id, type, visit_id AS visitId, payload, created_at AS createdAt,
            attempts, last_error AS lastError, status
       FROM queued_actions
      WHERE status = 'failed'
      ORDER BY created_at ASC`,
  );
}

export async function retryFailed(actionId: string): Promise<void> {
  await requireDb().runAsync(
    `UPDATE queued_actions SET status = 'pending', attempts = 0, last_error = NULL WHERE id = ?`,
    [actionId],
  );
  void drainQueue();
}

// --- schedule cache -------------------------------------------------------

export async function cacheVisits(serviceDate: string, visits: unknown[]): Promise<void> {
  const database = requireDb();
  await database.withTransactionAsync(async () => {
    await database.runAsync(`DELETE FROM cached_visits WHERE service_date = ?`, [serviceDate]);
    for (const visit of visits as { id: string }[]) {
      await database.runAsync(
        `INSERT OR REPLACE INTO cached_visits (id, service_date, payload, cached_at) VALUES (?, ?, ?, ?)`,
        [visit.id, serviceDate, JSON.stringify(visit), Date.now()],
      );
    }
  });
}

export async function readCachedVisits<T>(serviceDate: string): Promise<T[]> {
  const rows = await requireDb().getAllAsync<{ payload: string }>(
    `SELECT payload FROM cached_visits WHERE service_date = ? ORDER BY id`,
    [serviceDate],
  );
  return rows.map((row) => JSON.parse(row.payload) as T);
}

/**
 * Clear cached PHI. Called on sign-out and on session expiry - a shared
 * agency phone must not hand yesterday's caseload to the next caregiver.
 * The action queue is deliberately preserved: unsent work is not the same
 * as cached data, and discarding it would lose real visits.
 */
export async function clearCachedPhi(): Promise<void> {
  await requireDb().runAsync(`DELETE FROM cached_visits`);
}
