import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  Download,
  FileClock,
  RefreshCw,
  ShieldCheck,
} from 'lucide-react';
import { onsiteApi } from '@/api/supabase/adapter';
import { downloadPayrollCsv } from '@/lib/payroll-csv-download';
import { createPayrollExportPanelSession } from '@/lib/payroll-export-panel';

const displayDate = value => {
  const [year, month, day] = value.split('-').map(Number);
  return new Intl.DateTimeFormat('en-AU', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
    year: 'numeric',
  }).format(new Date(Date.UTC(year, month - 1, day)));
};

const displayTimestamp = value => new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Australia/Sydney',
}).format(new Date(value));

const SnapshotHash = ({ value }) => (
  <details className="mt-1 text-xs text-muted-foreground">
    <summary className="cursor-pointer font-mono font-bold text-primary">
      SHA-256 {value.slice(0, 12)}…
    </summary>
    <span className="mt-2 block break-all font-mono text-[10px] leading-5">{value}</span>
  </details>
);

export default function PayrollExportPanel({ context, currentContextRef }) {
  const {
    companyId,
    contextKey,
    contextVersion,
    periodEnd,
    periodStart,
    role,
    userId,
  } = context;
  const session = useMemo(() => {
    const scope = {
      userId,
      companyId,
      role,
      periodStart,
      periodEnd,
      contextVersion,
    };
    return createPayrollExportPanelSession({
      controller: onsiteApi.payrollExports.forContext(scope, () => currentContextRef.current),
      contextKey,
      getCurrentContextKey: () => currentContextRef.current?.contextKey ?? null,
    });
  }, [companyId, contextKey, contextVersion, currentContextRef, periodEnd, periodStart, role, userId]);
  const [panelState, setPanelState] = useState(session.getState);
  const [downloadState, setDownloadState] = useState({ busy: null, error: '', success: '' });
  const downloadBusyRef = useRef(false);

  useEffect(() => session.subscribe(setPanelState), [session]);
  useEffect(() => { void session.loadHistory(); }, [session]);

  const selectedSnapshotIsCurrent = panelState.snapshotState === 'ready'
    && panelState.selectedSnapshot
    && panelState.selectedSnapshot.periodStart === periodStart
    && panelState.selectedSnapshot.periodEnd === periodEnd
    && currentContextRef.current?.contextKey === contextKey;
  const busyCreating = ['creating', 'retrying'].includes(panelState.createState);

  const runDownload = (reportType) => {
    if (!selectedSnapshotIsCurrent || downloadBusyRef.current) return;
    downloadBusyRef.current = true;
    setDownloadState({ busy: reportType, error: '', success: '' });
    try {
      const result = downloadPayrollCsv(panelState.selectedSnapshot, reportType);
      setDownloadState({
        busy: null,
        error: '',
        success: `${result.reportType === 'weekly' ? 'Weekly Timesheet' : 'Job Labour Hours'} CSV downloaded from version ${panelState.selectedSnapshot.version}.`,
      });
    } catch {
      setDownloadState({
        busy: null,
        error: 'The selected payroll CSV could not be downloaded safely. No new snapshot was created.',
        success: '',
      });
    } finally {
      downloadBusyRef.current = false;
    }
  };

  return (
    <section className="rounded-3xl border border-emerald-500/20 bg-card p-4" aria-labelledby="payroll-exports-heading">
      <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <div className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl bg-primary/10">
              <FileClock className="h-5 w-5 text-primary" aria-hidden="true" />
            </div>
            <div>
              <h2 id="payroll-exports-heading" className="text-base font-black">Payroll Exports</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">Owner/Admin · immutable approved-hours snapshots</p>
            </div>
          </div>
          <p className="mt-3 text-sm font-bold">
            {displayDate(periodStart)} – {displayDate(periodEnd)}
          </p>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            Downloads use one selected server-approved snapshot. They never recalculate hours from current Time Entries.
          </p>
        </div>
        <button
          type="button"
          disabled={panelState.historyState !== 'ready' || !panelState.historyReconciled || busyCreating || panelState.canRetryCreate}
          onClick={() => session.requestFreshCreate()}
          className="flex min-h-11 flex-shrink-0 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-black text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
        >
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
          Create Payroll Snapshot
        </button>
      </div>

      {panelState.historyState === 'loading' && (
        <p className="mt-4 rounded-2xl border border-border bg-secondary/30 p-4 text-xs text-muted-foreground" role="status">
          Checking authoritative export history before a new snapshot can be created…
        </p>
      )}
      {panelState.historyState === 'error' && (
        <div className="mt-4 flex flex-col gap-3 rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4 sm:flex-row sm:items-center sm:justify-between" role="alert">
          <p className="text-xs text-amber-100">{panelState.historyError}</p>
          <button type="button" onClick={() => session.loadHistory()} className="flex min-h-9 items-center justify-center gap-2 rounded-xl bg-secondary px-3 text-xs font-black">
            <RefreshCw className="h-3.5 w-3.5" /> Retry history
          </button>
        </div>
      )}

      {panelState.freshCreateConfirmation && (
        <div className="mt-4 rounded-2xl border border-amber-400/20 bg-amber-400/5 p-4" role="alert">
          <div className="flex gap-3">
            <AlertTriangle className="mt-0.5 h-5 w-5 flex-shrink-0 text-amber-400" aria-hidden="true" />
            <div>
              <p className="text-sm font-black text-amber-100">Confirm a new immutable snapshot</p>
              <p className="mt-1 text-xs leading-5 text-amber-100/80">
                Export history has been reconciled and currently shows {panelState.history.length} {panelState.history.length === 1 ? 'version' : 'versions'}. This browser session cannot recover a request UUID lost by a reload. An uncertain earlier request may already have created an export that has not appeared in history yet.
              </p>
              <p className="mt-2 text-xs font-bold text-amber-100">Create a new version only after reviewing the history below.</p>
            </div>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            <button type="button" onClick={() => session.confirmFreshCreate()} className="min-h-10 rounded-xl bg-primary px-4 text-xs font-black text-primary-foreground">
              Create new snapshot anyway
            </button>
            <button type="button" onClick={() => session.cancelFreshCreate()} className="min-h-10 rounded-xl bg-secondary px-4 text-xs font-black">
              Cancel
            </button>
          </div>
        </div>
      )}

      {busyCreating && (
        <p className="mt-4 rounded-2xl border border-border bg-secondary/30 p-4 text-xs text-muted-foreground" role="status">
          {panelState.createState === 'retrying' ? 'Retrying once with the retained original request UUID…' : 'Creating one immutable payroll snapshot…'}
        </p>
      )}
      {panelState.createMessage && (
        <div className={`mt-4 rounded-2xl border p-4 text-xs leading-5 ${panelState.createState === 'ready' ? 'border-emerald-400/20 bg-emerald-400/5 text-emerald-200' : 'border-amber-400/20 bg-amber-400/5 text-amber-100'}`} role={panelState.createState === 'error' || panelState.createState === 'uncertain' ? 'alert' : 'status'}>
          <p>{panelState.createMessage}</p>
          {panelState.canRetryCreate && (
            <button type="button" onClick={() => session.retryCreate()} className="mt-3 min-h-10 rounded-xl bg-primary px-4 text-xs font-black text-primary-foreground">
              Retry with original request UUID
            </button>
          )}
        </div>
      )}

      <div className="mt-5 grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(18rem,0.7fr)]">
        <div>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-xs font-black uppercase tracking-wider text-muted-foreground">Export history · newest first</h3>
            {panelState.historyState === 'ready' && (
              <button type="button" onClick={() => session.loadHistory()} className="text-xs font-black text-primary">Refresh</button>
            )}
          </div>
          {panelState.historyState === 'ready' && panelState.history.length === 0 && (
            <p className="mt-3 rounded-2xl bg-secondary/30 p-4 text-xs leading-5 text-muted-foreground" role="status">
              No immutable payroll exports exist for this pay week.
            </p>
          )}
          {panelState.history.length > 0 && (
            <div className="mt-3 space-y-2">
              {panelState.history.map(item => (
                <article key={item.exportId} className={`rounded-2xl border p-4 ${panelState.selectedExportId === item.exportId ? 'border-primary/50 bg-primary/5' : 'border-border bg-secondary/20'}`}>
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                      <p className="text-sm font-black">Version {item.version}</p>
                      <p className="mt-1 text-xs text-muted-foreground">Created {displayTimestamp(item.createdAt)}</p>
                      <p className="mt-2 text-xs font-semibold">{item.workerCount} workers · {item.rowCount} rows · {item.totalHours} approved hrs</p>
                      <SnapshotHash value={item.snapshotHash} />
                    </div>
                    <button
                      type="button"
                      disabled={panelState.snapshotState === 'loading'}
                      onClick={() => session.selectExport(item.exportId)}
                      className="min-h-10 flex-shrink-0 rounded-xl bg-secondary px-3 text-xs font-black disabled:opacity-50"
                    >
                      {panelState.selectedExportId === item.exportId && panelState.snapshotState === 'loading' ? 'Retrieving…' : 'Select version'}
                    </button>
                  </div>
                </article>
              ))}
            </div>
          )}
          {panelState.nextBeforeVersion !== null && (
            <button
              type="button"
              disabled={panelState.historyState === 'loading'}
              onClick={() => session.loadHistory({ more: true })}
              className="mt-3 min-h-10 w-full rounded-xl border border-border bg-secondary/30 px-4 text-xs font-black disabled:opacity-50"
            >
              Load older export versions
            </button>
          )}
        </div>

        <aside className="rounded-2xl border border-border bg-secondary/20 p-4" aria-label="Selected payroll snapshot downloads">
          <h3 className="text-xs font-black uppercase tracking-wider text-muted-foreground">Selected immutable snapshot</h3>
          {panelState.snapshotState === 'idle' && <p className="mt-3 text-xs leading-5 text-muted-foreground">Select a historical version, or create a new snapshot, before downloading.</p>}
          {panelState.snapshotState === 'loading' && <p className="mt-3 text-xs text-muted-foreground" role="status">Retrieving and validating the selected immutable snapshot…</p>}
          {panelState.snapshotState === 'error' && <p className="mt-3 text-xs leading-5 text-amber-200" role="alert">{panelState.snapshotError}</p>}
          {selectedSnapshotIsCurrent && (
            <div className="mt-3">
              <div className="flex items-center gap-2 text-emerald-300">
                <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                <p className="text-sm font-black">Version {panelState.selectedSnapshot.version} validated</p>
              </div>
              <p className="mt-2 text-xs text-muted-foreground">Created {displayTimestamp(panelState.selectedSnapshot.createdAt)}</p>
              <p className="mt-2 text-xs text-muted-foreground">{panelState.selectedSnapshot.workerCount} workers · {panelState.selectedSnapshot.rowCount} rows</p>
              <p className="mt-1 text-lg font-black">{panelState.selectedSnapshot.totalHours} approved hrs</p>
              <SnapshotHash value={panelState.selectedSnapshot.snapshotHash} />
            </div>
          )}
          <div className="mt-4 grid gap-2">
            <button
              type="button"
              disabled={!selectedSnapshotIsCurrent || downloadBusyRef.current}
              onClick={() => runDownload('weekly')}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-primary px-4 text-xs font-black text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="Download Weekly Timesheet CSV from selected immutable snapshot"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {downloadState.busy === 'weekly' ? 'Preparing…' : 'Download Weekly Timesheet CSV'}
            </button>
            <button
              type="button"
              disabled={!selectedSnapshotIsCurrent || downloadBusyRef.current}
              onClick={() => runDownload('jobs')}
              className="flex min-h-11 items-center justify-center gap-2 rounded-xl bg-secondary px-4 text-xs font-black disabled:cursor-not-allowed disabled:opacity-50"
              aria-label="Download Job Labour Hours CSV from selected immutable snapshot"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              {downloadState.busy === 'jobs' ? 'Preparing…' : 'Download Job Labour Hours CSV'}
            </button>
          </div>
          {(downloadState.error || downloadState.success) && (
            <p className={`mt-3 text-xs leading-5 ${downloadState.error ? 'text-amber-200' : 'text-emerald-200'}`} role={downloadState.error ? 'alert' : 'status'}>
              {downloadState.error || downloadState.success}
            </p>
          )}
        </aside>
      </div>

      <p className="mt-4 flex items-start gap-2 text-[11px] leading-5 text-muted-foreground">
        <Clock3 className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
        Request UUID recovery is memory-only. Reloading this page can remove the only safe retry token for an uncertain create outcome; review authoritative history before approving another snapshot.
      </p>
    </section>
  );
}
