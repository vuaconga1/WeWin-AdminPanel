import { createHmac, timingSafeEqual } from 'node:crypto';
import pg from 'pg';

// Cap pool: shares DATABASE_URL with Prisma, sale-pipeline, and working-schedule.
const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 1 });
const maxBytes = 4 * 1024 * 1024;
const MAX_COLUMNS = 30;
const MAX_ROWS = 5000;
const MAX_CELL_LEN = 4000;

function reply(body, status = 200) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie, Authorization' },
  });
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export function isSensitiveLeaveHeader(header) {
  const text = String(header || '').trim();
  return /\be-?mail\b/i.test(text) || /địa\s*chỉ\s*email/i.test(text);
}

export function stripSensitiveLeaveColumns(headers, rows) {
  const keepIndices = [];
  const cleanHeaders = [];
  for (let i = 0; i < headers.length; i++) {
    if (isSensitiveLeaveHeader(headers[i])) continue;
    keepIndices.push(i);
    cleanHeaders.push(headers[i]);
  }
  const cleanRows = rows.map((row) => keepIndices.map((idx) => (idx < row.length ? row[idx] : '')));
  return { headers: cleanHeaders, rows: cleanRows };
}

function validatePayload(data) {
  if (!data || typeof data !== 'object') return null;
  const asOf = Date.parse(data.asOf);
  if (!Number.isFinite(asOf)) return null;
  const sheetName = typeof data.sheetName === 'string' ? data.sheetName.trim() : '';
  if (!sheetName || sheetName.length > 120) return null;
  if (!Array.isArray(data.headers) || data.headers.length < 1 || data.headers.length > MAX_COLUMNS) return null;
  const headers = [];
  for (const h of data.headers) {
    if (typeof h !== 'string') return null;
    const trimmed = h.trim();
    if (!trimmed || trimmed.length > 200) return null;
    headers.push(trimmed);
  }
  if (!Array.isArray(data.rows) || data.rows.length > MAX_ROWS) return null;
  const rows = [];
  for (const row of data.rows) {
    if (!Array.isArray(row) || row.length !== headers.length) return null;
    const cleanRow = [];
    for (const cell of row) {
      if (typeof cell !== 'string' || cell.length > MAX_CELL_LEN) return null;
      cleanRow.push(cell);
    }
    rows.push(cleanRow);
  }
  const stripped = stripSensitiveLeaveColumns(headers, rows);
  if (!stripped.headers.length) return null;
  return { asOf, sheetName, headers: stripped.headers, rows: stripped.rows };
}

/**
 * @param {Request} request
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null; rows: Record<string, unknown>[] }> }} [db]
 */
export async function receiveLeaveSchedule(request, db = pool) {
  if (request.method !== 'POST') return reply({ error: 'POST required' }, 405);
  const secret = process.env.LEAVE_SYNC_SECRET;
  if (!secret || secret.length < 32) return reply({ error: 'Missing server configuration' }, 503);
  const stamp = request.headers.get('x-leave-time') || '';
  const signature = request.headers.get('x-leave-signature') || '';
  if (
    !/^\d{10}$/.test(stamp) ||
    !/^[0-9a-f]{64}$/i.test(signature) ||
    Math.abs(Date.now() / 1000 - Number(stamp)) > 300
  ) {
    return reply({ error: 'Invalid signature' }, 403);
  }
  try {
    const body = await readBody(request);
    if (body === null) return reply({ error: 'Payload too large' }, 413);
    const expected = createHmac('sha256', secret).update(stamp + '\n').update(body).digest();
    const provided = Buffer.from(signature, 'hex');
    if (provided.length !== expected.length || !timingSafeEqual(expected, provided)) {
      return reply({ error: 'Invalid signature' }, 403);
    }
    let raw;
    try {
      raw = JSON.parse(body.toString('utf8'));
    } catch {
      return reply({ error: 'Invalid JSON' }, 400);
    }
    const parsed = validatePayload(raw);
    if (!parsed || Math.abs(parsed.asOf - Number(stamp) * 1000) > 420_000) {
      return reply({ error: 'Invalid leave schedule payload' }, 400);
    }
    await db.query(
      `INSERT INTO wewin_leave_schedule (id, synced_at, sheet_name, headers, rows)
       VALUES ('default', $1::timestamptz, $2, $3::jsonb, $4::jsonb)
       ON CONFLICT (id) DO UPDATE
       SET synced_at = EXCLUDED.synced_at,
           sheet_name = EXCLUDED.sheet_name,
           headers = EXCLUDED.headers,
           rows = EXCLUDED.rows
       WHERE wewin_leave_schedule.synced_at < EXCLUDED.synced_at`,
      [
        new Date(parsed.asOf).toISOString(),
        parsed.sheetName,
        JSON.stringify(parsed.headers),
        JSON.stringify(parsed.rows),
      ],
    );
    return reply({ ok: true, rows: parsed.rows.length, columns: parsed.headers.length });
  } catch {
    return reply({ error: 'Leave schedule store unavailable' }, 503);
  }
}

/**
 * @param {(request: Request) => boolean | Promise<boolean>} isAllowed
 * @param {{ query: (sql: string, params?: unknown[]) => Promise<{ rowCount: number | null; rows: Record<string, unknown>[] }> }} [db]
 */
export function createLeaveScheduleHandler(isAllowed, db = pool) {
  if (typeof isAllowed !== 'function') throw Error('Session access check required');
  return async function handle(request) {
    try {
      if ((await isAllowed(request)) !== true) return reply({ error: 'Access denied' }, 403);
      if (request.method !== 'GET') return reply({ error: 'GET required' }, 405);
      const result = await db.query(
        "SELECT synced_at, sheet_name, headers, rows FROM wewin_leave_schedule WHERE id = 'default'",
      );
      if (!result.rowCount) {
        return reply({
          syncedAt: null,
          sheetName: 'Biểu mẫu nghỉ phép',
          headers: [],
          rows: [],
        });
      }
      const row = result.rows[0];
      const headers = Array.isArray(row.headers) ? row.headers : [];
      const rows = Array.isArray(row.rows) ? row.rows : [];
      const clean = stripSensitiveLeaveColumns(headers, rows);
      return reply({
        syncedAt: row.synced_at,
        sheetName: row.sheet_name,
        headers: clean.headers,
        rows: clean.rows,
      });
    } catch {
      return reply({ error: 'Chưa đọc được dữ liệu lịch nghỉ.' }, 503);
    }
  };
}
