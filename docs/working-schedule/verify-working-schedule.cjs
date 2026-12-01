const assert = require('node:assert/strict');
const {createHmac} = require('node:crypto');
const {readFileSync} = require('node:fs');
const {join} = require('node:path');
const vm = require('node:vm');

const file = name => readFileSync(join(__dirname, name), 'utf8');
const secret = 'local-test-key-for-working-schedule';
const link = id => 'https://docs.google.com/spreadsheets/d/' + id + '/edit';
const rich = url => ({getLinkUrl:() => url});
const ids = ['WE2026-000018', 'WE2026-000015', 'WE2026-000019', 'WE2026-000021', 'WE2026-000023'];
const roster = [
  [ids[0], 'Nhân viên mẫu A', 'Link'], [ids[0], 'Nhân viên mẫu A', 'Link'],
  [ids[1], 'Nhân viên mẫu B', 'Link'], [ids[2], 'Nhân viên mẫu C', ''],
  [ids[3], 'Nhân viên mẫu D', 'Link'], [ids[4], 'Nhân viên mẫu E', 'Link'],
  ['', '', ''],
];

function history(day, end, hours) {
  return [
    ['Đăng ký lịch làm việc ngày ' + day + ' đến ' + end],
    ['Ngày', 'Thứ', 'Vào', 'Ra', 'Vào', 'Ra', 'Tổng giờ'],
    ...Array.from({length:7}, (_, i) => ['', '', i === 0 ? '09:00' : '', i === 0 ? '12:30' : '', '', '', i === 0 ? hours : '0']),
  ];
}

const reports = {
  a: {owner:ids[0], col:1, rows:[
    ...history('23/11/2026','29/11/2026','3'),
    ...history('30/11/2026','06/12/2026','0'),
    ...history('23/11/2026','29/11/2026','3,50'),
    ...history('16/11/2026','22/11/2026','3'),
    ...history('23/11/2026','29/11/2026','3').slice(0,3),
  ]},
  b: {owner:ids[1], col:10, rows:history('23/11/2026','29/11/2026','3,5')},
  d: {owner:ids[0], col:1, rows:[]},
  e: {owner:ids[4], col:1, rows:[]},
};

const rosterSheet = {
  getLastRow:() => roster.length + 3,
  getRange:(_r, col) => ({
    getDisplayValues:() => roster,
    getRichTextValues:() => roster.map(r => [rich(({[ids[1]]:link('b'),[ids[3]]:link('d'),[ids[4]]:link('e')})[r[0]] || '')]),
    getFormulas:() => roster.map(() => ['']),
  }),
};
const directorySheet = {
  getLastRow:() => 4,
  getRange:() => ({
    getValues:() => [[ids[0], '', 'Nhân viên mẫu A', '', '', '', '', '', 40, 'Link', 'Vận hành']],
    getRichTextValues:() => [[rich('')]],
    getFormulas:() => [['=HYPERLINK("' + link('a') + '"; "Link")']],
  }),
};
const sender = vm.createContext({
  console,
  SpreadsheetApp:{openById(id) {
    if (!reports[id]) return {getSheetByName(name) {return name === 'Dashboard_Working_Hours' ? rosterSheet : directorySheet;}};
    const report = reports[id];
    return {getSheetByName(name) {
      if (name === 'Hồ sơ') return {getRange:() => ({getDisplayValue:() => report.owner})};
      return {getLastRow:() => report.rows.length, getRange(_row, column) {
        assert.equal(column, report.col);
        return {getDisplayValues:() => report.rows};
      }};
    }};
  }},
  Utilities:{formatDate:() => '2026-12-01'},
});
vm.runInContext(file('WorkingScheduleSync.gs'), sender);
const output = vm.runInContext('buildWorkingSchedule_()', sender);
assert.equal(output.count, 5);
assert.equal(output.currentWeek, '2026-11-30');
assert.equal(output.weeks['2026-11-23'][0].totalHours, 3.5);
assert.equal(output.weeks['2026-11-23'][1].totalHours, 3.5);
assert.equal(output.weeks['2026-11-16'][0].status, 'submitted');
assert.equal(output.weeks['2026-11-30'][0].totalHours, 0);
assert.equal(output.weeks['2026-11-30'][0].team, 'Vận hành');
assert.equal(output.weeks['2026-11-30'][1].status, 'not_submitted');
assert.equal(output.weeks['2026-11-30'][2].status, 'missing_link');
assert.equal(output.weeks['2026-11-30'][3].status, 'report_mismatch');
assert.equal(output.weeks['2026-11-30'][4].status, 'not_submitted');

async function verifyServer() {
  process.env.WORK_SCHEDULE_SYNC_SECRET = secret;
  const store = new Map();
  globalThis.testPool = {async query(sql, args) {
    if (sql.includes('INSERT')) {
      for (const row of JSON.parse(args[1])) {
        if (!store.has(row.week) || store.get(row.week).synced_at < args[0]) {
          store.set(row.week, {people:row.people, synced_at:args[0]});
        }
      }
      return {};
    }
    if (!args) return {rows:[...store.keys()].sort().reverse().map(week => ({week}))};
    const item = store.get(args[0]);
    return {rows:item ? [item] : [], rowCount:item ? 1 : 0};
  }};
  const source = file('working-schedule-server.mjs')
    .replace("import pg from 'pg';", '')
    .replace('const pool = new pg.Pool({connectionString:process.env.DATABASE_URL});', 'const pool = globalThis.testPool;');
  const server = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
  const url = 'https://example.test/api/admin/working-schedule';
  const stamp = String(Math.floor(Date.now() / 1000));
  const body = JSON.stringify({...output, weeks:Object.fromEntries(Object.entries(output.weeks).slice(0,4))});
  const signature = createHmac('sha256', secret).update(stamp + '\n' + body).digest('hex');
  const signed = data => new Request(url, {method:'POST', body:data,
    headers:{'x-schedule-time':stamp, 'x-schedule-signature':signature}});
  assert.equal((await server.receiveWorkingSchedule(signed(body + ' '))).status, 403);
  assert.equal((await server.receiveWorkingSchedule(signed(body))).status, 200);
  const denied = server.createWorkingScheduleHandler(() => false);
  assert.equal((await denied(new Request(url))).status, 403);
  const admin = server.createWorkingScheduleHandler(() => true);
  const index = await (await admin(new Request(url))).json();
  assert.ok(index.weeks.includes('2026-11-16'));
  assert.equal((await admin(new Request(url + '?week=2026-11-24'))).status, 400);
  const previous = await (await admin(new Request(url + '?week=2026-11-23'))).json();
  assert.equal(previous.people[0].totalHours, 3.5);
  console.log('PASS: roster, both history layouts, old weeks, duplicate submission, zero hours, signatures and admin access');
}
verifyServer().catch(error => {console.error(error); process.exitCode = 1;});
