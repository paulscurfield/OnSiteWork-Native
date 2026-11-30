import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { createPayrollExportPanelSession } from '../../src/lib/payroll-export-panel.js';
import {
  canReadCompanyTimesheets,
  resolveTimesheetReadScope,
} from '../../src/lib/timesheet-access.js';

const IDS = {
  export1: '10000000-0000-4000-8000-000000000001',
  export2: '10000000-0000-4000-8000-000000000002',
  request: '10000000-0000-4000-8000-000000000003',
};

const item = (version, exportId = IDS.export1) => Object.freeze({
  exportId,
  version,
  createdAt: '2026-11-30T01:02:03.456+00:00',
  periodTimezone: 'Australia/Sydney',
  workerCount: 1,
  rowCount: 1,
  totalHours: '8.00',
  totalHoursHundredths: 800,
  snapshotHash: String(version).repeat(64),
  hasNewerVersion: version < 2,
});

const readySnapshot = (exportId = IDS.export1, version = 2) => Object.freeze({
  state: 'ready',
  exportId,
  requestId: IDS.request,
  version,
  periodStart: '2026-11-23',
  periodEnd: '2026-11-29',
  periodTimezone: 'Australia/Sydney',
  createdAt: '2026-11-30T01:02:03.456+00:00',
  workerCount: 1,
  rowCount: 1,
  totalHours: '8.00',
  totalHoursHundredths: 800,
  lockedPeriodIds: Object.freeze(['20000000-0000-4000-8000-000000000001']),
  snapshotHash: 'a'.repeat(64),
  rows: Object.freeze([]),
});

const history = (exports = [], nextBeforeVersion = null) => Object.freeze({
  state: 'ready',
  periodStart: '2026-11-23',
  periodEnd: '2026-11-29',
  exports: Object.freeze(exports),
  nextBeforeVersion,
});

const deferred = () => {
  let resolve;
  let reject;
  const promise = new Promise((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
};

const harness = (overrides = {}) => {
  const calls = [];
  const token = Object.freeze({ requestId: IDS.request });
  let currentKey = 'company:week:1';
  const controller = {
    prepareCreate() {
      calls.push(['prepare']);
      return token;
    },
    async create(candidate, options) {
      calls.push(['create', candidate, options]);
      return overrides.create ? overrides.create(candidate, options) : readySnapshot();
    },
    clearCreateRequest(candidate) {
      calls.push(['clear', candidate]);
      return true;
    },
    async list(options) {
      calls.push(['list', options]);
      return overrides.list ? overrides.list(options) : history();
    },
    async get(exportId) {
      calls.push(['get', exportId]);
      return overrides.get ? overrides.get(exportId) : readySnapshot(exportId);
    },
  };
  const session = createPayrollExportPanelSession({
    controller,
    contextKey: 'company:week:1',
    getCurrentContextKey: () => currentKey,
  });
  return {
    calls,
    controller,
    session,
    setCurrentKey: value => { currentKey = value; },
    token,
  };
};

const readSource = relativePath => fs.readFileSync(
  new URL(`../../${relativePath}`, import.meta.url),
  'utf8',
);

test('Timesheets mounts Payroll Exports only inside the verified company context and before administration', () => {
  const source = readSource('src/pages/Timesheets.jsx');
  assert.match(source, /visibleResult && view === 'company' && requestKey/);
  assert.match(source, /timesheetScope\.userId/);
  assert.match(source, /timesheetScope\.companyId/);
  assert.match(source, /timesheetScope\.role/);
  assert.match(source, /currentPayrollContextRef\.current = payrollContext/);
  assert.match(source, /currentPayrollContextRef\.current\?\.timesheetRequestKey === requestKey/);
  assert.match(source, /nextPayrollContextKey \? \{/);
  assert.match(source, /\} : retainedPayrollContext/);
  const panel = source.indexOf('<PayrollExportPanel');
  const administration = source.indexOf('aria-label="Timesheet administration"');
  assert.ok(panel > source.indexOf('aria-label="Pay week navigation"'));
  assert.ok(panel < administration);
});

test('only authenticated Owner/Admin membership can form the panel visibility scope', () => {
  const input = role => ({
    userId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    company: { id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', name: 'Synthetic Company' },
    membership: {
      user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      company_id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
      role,
    },
  });
  assert.equal(canReadCompanyTimesheets(resolveTimesheetReadScope(input('owner'))), true);
  assert.equal(canReadCompanyTimesheets(resolveTimesheetReadScope(input('admin'))), true);
  assert.equal(canReadCompanyTimesheets(resolveTimesheetReadScope(input('worker'))), false);
  assert.equal(resolveTimesheetReadScope({ ...input('admin'), userId: null }), null);
  assert.equal(resolveTimesheetReadScope({ ...input('admin'), company: null }), null);
});

test('fresh creation is unavailable until authoritative history is reconciled and explicitly confirmed', async () => {
  const sample = harness({ list: async () => history([item(2)]) });
  assert.equal(sample.session.requestFreshCreate(), false);
  assert.equal(sample.calls.length, 0);
  await sample.session.loadHistory();
  assert.equal(sample.session.getState().historyReconciled, true);
  assert.equal(sample.session.requestFreshCreate(), true);
  assert.equal(sample.session.getState().freshCreateConfirmation, true);
  assert.equal(sample.calls.filter(([name]) => name === 'create').length, 0);
});

test('successful creation uses one prepared token, selects the validated snapshot and refreshes history', async () => {
  let listCount = 0;
  const sample = harness({
    list: async () => {
      listCount += 1;
      return history(listCount === 1 ? [] : [item(2)]);
    },
  });
  await sample.session.loadHistory();
  sample.session.requestFreshCreate();
  assert.equal(await sample.session.confirmFreshCreate(), true);
  const createCall = sample.calls.find(([name]) => name === 'create');
  assert.strictEqual(createCall[1], sample.token);
  assert.deepEqual(createCall[2], { retry: false });
  assert.equal(sample.session.getState().selectedSnapshot.exportId, IDS.export1);
  assert.equal(sample.session.getState().createState, 'ready');
  assert.equal(sample.calls.filter(([name]) => name === 'list').length, 2);
  assert.equal(sample.calls.filter(([name]) => name === 'clear').length, 1);
});

test('no-data creation never exposes a downloadable snapshot', async () => {
  const sample = harness({
    create: async () => Object.freeze({
      state: 'no_data',
      periodStart: '2026-11-23',
      periodEnd: '2026-11-29',
      periodTimezone: 'Australia/Sydney',
    }),
  });
  await sample.session.loadHistory();
  sample.session.requestFreshCreate();
  await sample.session.confirmFreshCreate();
  assert.equal(sample.session.getState().createState, 'no_data');
  assert.equal(sample.session.getState().selectedSnapshot, null);
  assert.equal(sample.session.getState().snapshotState, 'idle');
});

test('repeated create confirmation cannot submit the same request concurrently', async () => {
  const pending = deferred();
  const sample = harness({ create: async () => pending.promise });
  await sample.session.loadHistory();
  sample.session.requestFreshCreate();
  const first = sample.session.confirmFreshCreate();
  assert.equal(await sample.session.confirmFreshCreate(), false);
  assert.equal(sample.calls.filter(([name]) => name === 'create').length, 1);
  pending.resolve(readySnapshot());
  await first;
});

test('uncertain creation retains the exact token and retries only after an explicit action', async () => {
  let attempt = 0;
  const sample = harness({
    create: async () => {
      attempt += 1;
      if (attempt === 1) throw Object.assign(new Error('offline'), { code: 'NETWORK_UNCERTAIN' });
      return readySnapshot();
    },
  });
  await sample.session.loadHistory();
  sample.session.requestFreshCreate();
  assert.equal(await sample.session.confirmFreshCreate(), false);
  assert.equal(sample.session.getState().createState, 'uncertain');
  assert.equal(sample.session.getState().canRetryCreate, true);
  assert.equal(sample.calls.filter(([name]) => name === 'create').length, 1);
  assert.equal(await sample.session.retryCreate(), true);
  const creates = sample.calls.filter(([name]) => name === 'create');
  assert.equal(creates.length, 2);
  assert.strictEqual(creates[0][1], creates[1][1]);
  assert.strictEqual(creates[0][1], sample.token);
  assert.deepEqual(creates.map(call => call[2]), [{ retry: false }, { retry: true }]);
});

test('history pagination remains newest-first and never invokes create', async () => {
  const sample = harness({
    list: async ({ beforeVersion }) => beforeVersion === null
      ? history([item(2)], 2)
      : history([item(1, IDS.export2)]),
  });
  await sample.session.loadHistory();
  await sample.session.loadHistory({ more: true });
  assert.deepEqual(sample.session.getState().history.map(entry => entry.version), [2, 1]);
  assert.deepEqual(sample.calls.filter(([name]) => name === 'list').map(([, options]) => options), [
    { beforeVersion: null, limit: 20 },
    { beforeVersion: 2, limit: 20 },
  ]);
  assert.equal(sample.calls.some(([name]) => name === 'create'), false);
});

test('duplicate or conflicting history pages fail closed', async () => {
  const sample = harness({
    list: async ({ beforeVersion }) => beforeVersion === null
      ? history([item(2)], 2)
      : history([item(2)]),
  });
  await sample.session.loadHistory();
  assert.equal(await sample.session.loadHistory({ more: true }), false);
  assert.equal(sample.session.getState().historyState, 'error');
  assert.match(sample.session.getState().historyError, /validated/);
});

test('history RPC errors expose a safe retry state and never enable fresh creation', async () => {
  let attempt = 0;
  const sample = harness({
    list: async () => {
      attempt += 1;
      if (attempt === 1) throw Object.assign(new Error('private backend detail'), { code: 'RPC_FAILED' });
      return history();
    },
  });
  assert.equal(await sample.session.loadHistory(), false);
  assert.equal(sample.session.getState().historyState, 'error');
  assert.equal(sample.session.getState().historyReconciled, false);
  assert.doesNotMatch(sample.session.getState().historyError, /private backend detail/);
  assert.equal(sample.session.requestFreshCreate(), false);
  assert.equal(await sample.session.loadHistory(), true);
  assert.equal(sample.session.getState().historyState, 'ready');
});

test('historical selection retrieves the chosen immutable export without creating a snapshot', async () => {
  const sample = harness({ list: async () => history([item(2)]) });
  await sample.session.loadHistory();
  assert.equal(await sample.session.selectExport(IDS.export1), true);
  assert.equal(sample.session.getState().selectedSnapshot.exportId, IDS.export1);
  assert.deepEqual(sample.calls.filter(([name]) => name === 'get'), [['get', IDS.export1]]);
  assert.equal(sample.calls.some(([name]) => name === 'create'), false);
});

test('out-of-order snapshot responses cannot replace the latest selected version', async () => {
  const first = deferred();
  const second = deferred();
  const sample = harness({
    list: async () => history([item(2), item(1, IDS.export2)]),
    get: exportId => exportId === IDS.export1 ? first.promise : second.promise,
  });
  await sample.session.loadHistory();
  const firstSelection = sample.session.selectExport(IDS.export1);
  const secondSelection = sample.session.selectExport(IDS.export2);
  second.resolve(readySnapshot(IDS.export2, 1));
  await secondSelection;
  first.resolve(readySnapshot(IDS.export1, 2));
  await firstSelection;
  assert.equal(sample.session.getState().selectedExportId, IDS.export2);
  assert.equal(sample.session.getState().selectedSnapshot.exportId, IDS.export2);
});

test('company, role or week changes discard late history and snapshot results', async () => {
  const pendingHistory = deferred();
  const sample = harness({ list: async () => pendingHistory.promise });
  const operation = sample.session.loadHistory();
  sample.setCurrentKey('company:week:2');
  pendingHistory.resolve(history([item(2)]));
  assert.equal(await operation, false);
  assert.equal(sample.session.getState().history.length, 0);
});

test('panel documents reload risk, keeps snapshots in memory and uses one selection for both downloads', () => {
  const panel = readSource('src/components/payroll/PayrollExportPanel.jsx');
  const session = readSource('src/lib/payroll-export-panel.js');
  assert.match(panel, /cannot recover a request UUID lost by a reload/);
  assert.match(panel, /Retry with original request UUID/);
  assert.match(panel, /runDownload\('weekly'\)/);
  assert.match(panel, /runDownload\('jobs'\)/);
  assert.match(panel, /downloadPayrollCsv\(panelState\.selectedSnapshot, reportType\)/);
  assert.doesNotMatch(`${panel}\n${session}`, /localStorage|sessionStorage|indexedDB|console\./iu);
});

test('panel exposes accessible loading, error, empty and download states without raw RPC names', () => {
  const panel = readSource('src/components/payroll/PayrollExportPanel.jsx');
  assert.match(panel, /aria-labelledby="payroll-exports-heading"/);
  assert.match(panel, /role="status"/);
  assert.match(panel, /role="alert"/);
  assert.match(panel, /No immutable payroll exports exist/);
  assert.match(panel, /Download Weekly Timesheet CSV from selected immutable snapshot/);
  assert.match(panel, /Download Job Labour Hours CSV from selected immutable snapshot/);
  assert.match(panel, /disabled={!selectedSnapshotIsCurrent \|\| downloadBusyRef\.current}/);
  assert.doesNotMatch(panel, /create_payroll_export_admin|list_payroll_exports_admin|get_payroll_export_admin/u);
});
