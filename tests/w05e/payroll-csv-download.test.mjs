import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { parsePayrollExportResponse } from '../../src/lib/payroll-export-contract.js';
import {
  downloadPayrollCsv,
  payrollCsvFilename,
} from '../../src/lib/payroll-csv-download.js';

const IDS = {
  export: '10000000-0000-4000-8000-000000000001',
  request: '10000000-0000-4000-8000-000000000002',
  worker: '20000000-0000-4000-8000-000000000001',
  period: '30000000-0000-4000-8000-000000000001',
  entry: '40000000-0000-4000-8000-000000000001',
  job: '50000000-0000-4000-8000-000000000001',
};

const snapshot = () => parsePayrollExportResponse({
  state: 'ready',
  export_id: IDS.export,
  request_id: IDS.request,
  version: 3,
  period_start: '2026-11-23',
  period_end: '2026-11-29',
  period_timezone: 'Australia/Sydney',
  created_at: '2026-11-30T01:02:03.456+00:00',
  worker_count: 1,
  row_count: 1,
  total_hours: '8.00',
  locked_period_ids: [IDS.period],
  snapshot_hash: 'abcdef0123456789'.repeat(4),
  rows: [{
    entry_id: IDS.entry,
    worker_reference_id: IDS.worker,
    worker_name: 'Private Worker Name',
    worker_email: 'private.worker@example.invalid',
    period_id: IDS.period,
    locked_at_utc: '2026-11-30T00:30:00.000000Z',
    work_date: '2026-11-24',
    start_time_utc: '2026-11-23T21:00:00.000000Z',
    finish_time_utc: '2026-11-24T05:30:00.000000Z',
    start_time_local: '2026-11-24T08:00:00.000000',
    finish_time_local: '2026-11-24T16:30:00.000000',
    period_timezone: 'Australia/Sydney',
    lunch_break_minutes: 30,
    total_hours: '8.00',
    worker_week_total_hours: '8.00',
    entry_status: 'completed',
    job_id: IDS.job,
    job_number: 'J-100',
    job_name: 'Synthetic Job',
  }],
}, IDS.request);

const browserHarness = ({ failClick = false } = {}) => {
  const events = [];
  const body = {
    appendChild(anchor) {
      events.push(['append', anchor.download]);
      anchor.parentNode = body;
    },
    removeChild(anchor) {
      events.push(['remove', anchor.download]);
      anchor.parentNode = null;
    },
  };
  const anchor = {
    parentNode: null,
    click() {
      events.push(['click', this.download]);
      if (failClick) throw new Error('blocked');
    },
  };
  const documentObject = {
    body,
    createElement(name) {
      assert.equal(name, 'a');
      return anchor;
    },
  };
  const urlApi = {
    createObjectURL(blob) {
      events.push(['create-url', blob]);
      return 'blob:payroll-test';
    },
    revokeObjectURL(value) {
      events.push(['revoke-url', value]);
    },
  };
  class BlobCtor {
    constructor(parts, options) {
      this.parts = parts;
      this.type = options.type;
    }
  }
  return { anchor, BlobCtor, documentObject, events, urlApi };
};

test('filenames are deterministic and contain only report, week, version and hash identity', () => {
  const value = snapshot();
  const weekly = payrollCsvFilename(value, 'weekly');
  const jobs = payrollCsvFilename(value, 'jobs');
  assert.equal(weekly, 'weekly-timesheet_2026-11-23-to-2026-11-29_v3_abcdef012345.csv');
  assert.equal(jobs, 'job-labour-hours_2026-11-23-to-2026-11-29_v3_abcdef012345.csv');
  assert.doesNotMatch(`${weekly}\n${jobs}`, /Private|Worker|example/iu);
  assert.equal(payrollCsvFilename(value, 'weekly'), weekly);
});

test('weekly download preserves the serializer BOM, CRLF and UTF-8 CSV MIME type', () => {
  const browser = browserHarness();
  downloadPayrollCsv(snapshot(), 'weekly', browser);
  const blob = browser.events.find(([name]) => name === 'create-url')[1];
  const csv = blob.parts[0];
  assert.equal(blob.type, 'text/csv;charset=utf-8');
  assert.equal(csv.startsWith('\uFEFF"Weekly Timesheet"'), true);
  assert.equal(csv.startsWith('\uFEFF\uFEFF'), false);
  assert.equal(csv.endsWith('\r\n'), true);
  assert.equal(csv.replaceAll('\r\n', '').includes('\n'), false);
});

test('job download uses the same selected snapshot and correct immutable report', () => {
  const value = snapshot();
  const browser = browserHarness();
  const result = downloadPayrollCsv(value, 'jobs', browser);
  const csv = browser.events.find(([name]) => name === 'create-url')[1].parts[0];
  assert.equal(result.reportType, 'jobs');
  assert.match(csv, /"Job Labour Hours"/);
  assert.match(csv, /"8\.00"/);
  assert.match(result.filename, /_v3_abcdef012345\.csv$/u);
});

test('temporary anchor is removed and object URL is revoked after a successful click', () => {
  const browser = browserHarness();
  const result = downloadPayrollCsv(snapshot(), 'weekly', browser);
  assert.deepEqual(browser.events.map(([name]) => name), [
    'create-url', 'append', 'click', 'remove', 'revoke-url',
  ]);
  assert.equal(browser.anchor.parentNode, null);
  assert.equal(browser.events.at(-1)[1], 'blob:payroll-test');
  assert.equal(browser.anchor.download, result.filename);
});

test('temporary resources are cleaned up when the browser click fails', () => {
  const browser = browserHarness({ failClick: true });
  assert.throws(
    () => downloadPayrollCsv(snapshot(), 'weekly', browser),
    /could not be prepared safely/,
  );
  assert.deepEqual(browser.events.map(([name]) => name), [
    'create-url', 'append', 'click', 'remove', 'revoke-url',
  ]);
  assert.equal(browser.anchor.parentNode, null);
});

test('unsupported reports and unavailable browser primitives fail closed', () => {
  assert.throws(() => payrollCsvFilename(snapshot(), 'myob'), /Unsupported/);
  assert.throws(
    () => downloadPayrollCsv(snapshot(), 'weekly', { documentObject: null }),
    /unavailable/,
  );
});

test('download utility contains no RPC, mutable table, payload logging or persistent storage path', () => {
  const source = fs.readFileSync(
    new URL('../../src/lib/payroll-csv-download.js', import.meta.url),
    'utf8',
  );
  assert.doesNotMatch(source, /supabase|\.from\(|time_entries|profiles|console\.|localStorage|sessionStorage|indexedDB/iu);
  assert.match(source, /revokeObjectURL/);
  assert.match(source, /removeChild/);
});
