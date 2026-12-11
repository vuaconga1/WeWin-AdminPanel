import { createHmac, timingSafeEqual } from 'node:crypto';
import pg from 'pg';

// Cap pool: this module shares DATABASE_URL with Prisma + sale-pipeline on Vercel.
const pool = new pg.Pool({connectionString:process.env.DATABASE_URL, max:1});
const statuses = new Set([
  'submitted', 'not_submitted', 'missing_link', 'missing_history',
  'unreadable', 'report_mismatch', 'invalid_history',
]);
const maxBytes = 4 * 1024 * 1024;

function reply(body, status = 200) {
  return Response.json(body, {status, headers:{'Cache-Control':'private, no-store', Vary:'Cookie, Authorization'}});
}

async function readBody(request) {
  const reader = request.body?.getReader();
  if (!reader) return Buffer.alloc(0);
  const chunks = [];
  let length = 0;
  try {
    while (true) {
      const {value, done} = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
}

function isMonday(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + 'T00:00:00Z');
  return date.getUTCDay() === 1 && date.toISOString().slice(0, 10) === value;
}

function validPeople(rows) {
  if (!Array.isArray(rows) || !rows.length) return false;
  const ids = new Set();
  for (const row of rows) {
    if (!row || typeof row.id !== 'string' || !row.id.trim() || ids.has(row.id) ||
        typeof row.name !== 'string' || typeof row.team !== 'string' || !statuses.has(row.status)) return false;
    ids.add(row.id);
    if (row.status === 'submitted') {
      if (!Array.isArray(row.days) || row.days.length !== 7 || !Number.isFinite(row.totalHours)) return false;
      for (const day of row.days) {
        if (!day || !Number.isFinite(day.hours) || !Array.isArray(day.shifts) || day.shifts.length > 2 ||
            !day.shifts.every(shift => shift && [1,2].includes(shift.ca) &&
              typeof shift.from === 'string' && typeof shift.to === 'string')) return false;
      }
    } else if (row.days !== null || row.totalHours !== null) return false;
  }
  return true;
}

export async function receiveWorkingSchedule(request) {
  if (request.method !== 'POST') return reply({error:'POST required'}, 405);
  const secret = process.env.WORK_SCHEDULE_SYNC_SECRET;
  if (!secret || secret.length < 32) return reply({error:'Missing server configuration'}, 503);
  const stamp = request.headers.get('x-schedule-time') || '';
  const signature = request.headers.get('x-schedule-signature') || '';
  if (!/^\d{10}$/.test(stamp) || !/^[0-9a-f]{64}$/.test(signature) ||
      Math.abs(Date.now() / 1000 - Number(stamp)) > 300) return reply({error:'Invalid signature'}, 403);
  try {
    const body = await readBody(request);
    if (body === null) return reply({error:'Payload too large'}, 413);
    const expected = createHmac('sha256', secret).update(stamp + '\n').update(body).digest();
    if (!timingSafeEqual(expected, Buffer.from(signature, 'hex'))) return reply({error:'Invalid signature'}, 403);
    let data;
    try { data = JSON.parse(body.toString('utf8')); } catch { return reply({error:'Invalid JSON'}, 400); }
    const asOf = Date.parse(data?.asOf);
    const weeks = Object.entries(data?.weeks || {});
    if (!Number.isFinite(asOf) || !isMonday(data?.currentWeek) || Math.abs(asOf - Number(stamp) * 1000) > 420000 ||
        !weeks.length || weeks.length > 8 ||
        weeks.some(([week, rows]) => !isMonday(week) || !validPeople(rows))) {
      return reply({error:'Invalid week data'}, 400);
    }
    const batch = weeks.map(([week, rows]) => ({
      week, people:rows.map(({id, name, team, status, days, totalHours}) => ({id, name, team, status, days, totalHours})),
    }));
    await pool.query(`
      INSERT INTO wewin_working_schedule (week_start, synced_at, people)
      SELECT packet.week, $1::timestamptz, packet.people
      FROM jsonb_to_recordset($2::jsonb) AS packet(week date, people jsonb)
      ON CONFLICT (week_start) DO UPDATE SET synced_at = EXCLUDED.synced_at, people = EXCLUDED.people
      WHERE wewin_working_schedule.synced_at < EXCLUDED.synced_at
    `, [new Date(asOf).toISOString(), JSON.stringify(batch)]);
    return reply({ok:true, weeks:weeks.length});
  } catch {
    return reply({error:'Schedule store unavailable'}, 503);
  }
}

export function createWorkingScheduleHandler(isAdmin) {
  if (typeof isAdmin !== 'function') throw Error('Admin session check required');
  return async function handle(request) {
    try {
      if (await isAdmin(request) !== true) return reply({error:'Admin access required'}, 403);
      if (request.method !== 'GET') return reply({error:'GET required'}, 405);
      const week = new URL(request.url).searchParams.get('week');
      if (week === null) {
        const result = await pool.query("SELECT to_char(week_start, 'YYYY-MM-DD') AS week FROM wewin_working_schedule ORDER BY week_start DESC");
        return reply({weeks:result.rows.map(row => row.week)});
      }
      if (!isMonday(week)) return reply({error:'Invalid week'}, 400);
      const result = await pool.query('SELECT synced_at, people FROM wewin_working_schedule WHERE week_start = $1', [week]);
      if (!result.rowCount) return reply({error:'Tuần này chưa có dữ liệu đồng bộ.'}, 404);
      const row = result.rows[0];
      return reply({week, syncedAt:row.synced_at, people:row.people});
    } catch {
      return reply({error:'Chưa đọc được kho lịch làm việc.'}, 503);
    }
  };
}
