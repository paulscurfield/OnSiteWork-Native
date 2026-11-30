import {
  createPayrollCsvModel,
  serializeJobLabourHoursCsv,
  serializeWeeklyTimesheetCsv,
} from './payroll-csv.js';

const REPORTS = Object.freeze({
  weekly: Object.freeze({
    filename: 'weekly-timesheet',
    serialize: serializeWeeklyTimesheetCsv,
  }),
  jobs: Object.freeze({
    filename: 'job-labour-hours',
    serialize: serializeJobLabourHoursCsv,
  }),
});

const safeFilenamePart = value => String(value)
  .toLowerCase()
  .replace(/[^a-z0-9-]+/gu, '-')
  .replace(/^-+|-+$/gu, '')
  .slice(0, 80);

export const payrollCsvFilename = (snapshot, reportType) => {
  const report = REPORTS[reportType];
  if (!report) throw new Error('Unsupported payroll CSV report.');
  const model = createPayrollCsvModel(snapshot);
  const week = safeFilenamePart(`${model.periodStart}-to-${model.periodEnd}`);
  const version = safeFilenamePart(`v${model.version}`);
  const identity = safeFilenamePart(model.snapshotHash.slice(0, 12));
  if (!week || !version || !identity) throw new Error('Payroll CSV filename was invalid.');
  return `${report.filename}_${week}_${version}_${identity}.csv`;
};

export function downloadPayrollCsv(snapshot, reportType, {
  BlobCtor = globalThis.Blob,
  documentObject = globalThis.document,
  urlApi = globalThis.URL,
} = {}) {
  const report = REPORTS[reportType];
  if (
    !report
    || typeof BlobCtor !== 'function'
    || !documentObject?.body
    || typeof documentObject.createElement !== 'function'
    || typeof urlApi?.createObjectURL !== 'function'
    || typeof urlApi?.revokeObjectURL !== 'function'
  ) throw new Error('Payroll CSV download is unavailable in this browser.');

  const model = createPayrollCsvModel(snapshot);
  const csv = report.serialize(model);
  const filename = payrollCsvFilename(snapshot, reportType);
  const blob = new BlobCtor([csv], { type: 'text/csv;charset=utf-8' });
  const anchor = documentObject.createElement('a');
  let objectUrl = null;

  try {
    objectUrl = urlApi.createObjectURL(blob);
    anchor.href = objectUrl;
    anchor.download = filename;
    anchor.hidden = true;
    documentObject.body.appendChild(anchor);
    anchor.click();
    return Object.freeze({ filename, reportType });
  } catch {
    throw new Error('Payroll CSV download could not be prepared safely.');
  } finally {
    if (anchor.parentNode) anchor.parentNode.removeChild(anchor);
    if (objectUrl !== null) urlApi.revokeObjectURL(objectUrl);
  }
}
