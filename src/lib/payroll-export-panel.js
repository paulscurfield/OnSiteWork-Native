const EMPTY_HISTORY = Object.freeze([]);

const initialState = () => Object.freeze({
  historyState: String('idle'),
  history: EMPTY_HISTORY,
  nextBeforeVersion: null,
  historyError: '',
  historyReconciled: false,
  freshCreateConfirmation: false,
  createState: String('idle'),
  createMessage: '',
  canRetryCreate: false,
  snapshotState: String('idle'),
  snapshotError: '',
  selectedExportId: null,
  selectedSnapshot: null,
});

export const payrollExportUiErrorMessage = error => {
  if (error?.code === 'STALE_CONTEXT') {
    return 'The active company, role or payroll week changed. Previous results were discarded.';
  }
  if (error?.code === '42501' || error?.code === '28000') {
    return 'Owner or Admin access to the active company could not be confirmed.';
  }
  if (error?.code === 'INVALID_RESPONSE') {
    return 'The payroll export response could not be safely validated.';
  }
  if (error?.code === 'P0002') {
    return 'That payroll export is no longer available in the active company.';
  }
  return 'The payroll export request could not be completed safely.';
};

const validateHistory = history => {
  const ids = new Set();
  const versions = new Set();
  for (let index = 0; index < history.length; index += 1) {
    const item = history[index];
    if (
      ids.has(item.exportId)
      || versions.has(item.version)
      || (index > 0 && history[index - 1].version <= item.version)
    ) throw Object.assign(new Error('Payroll export history was invalid'), { code: 'INVALID_RESPONSE' });
    ids.add(item.exportId);
    versions.add(item.version);
  }
  return Object.freeze(history);
};

export function createPayrollExportPanelSession({
  controller,
  contextKey,
  getCurrentContextKey,
}) {
  if (
    !controller
    || typeof controller.prepareCreate !== 'function'
    || typeof controller.create !== 'function'
    || typeof controller.clearCreateRequest !== 'function'
    || typeof controller.list !== 'function'
    || typeof controller.get !== 'function'
    || typeof contextKey !== 'string'
    || contextKey.length === 0
    || typeof getCurrentContextKey !== 'function'
  ) throw new Error('A scoped payroll export controller is required.');

  let state = initialState();
  let requestToken = null;
  let createInFlight = null;
  let historyInFlight = null;
  let historySequence = 0;
  let snapshotSequence = 0;
  let disposed = false;
  const listeners = new Set();

  const isCurrent = () => !disposed && getCurrentContextKey() === contextKey;

  const publish = patch => {
    if (!isCurrent()) return;
    state = Object.freeze({ ...state, ...patch });
    for (const listener of listeners) listener(state);
  };

  const clearRequestToken = () => {
    if (!requestToken) return;
    try {
      controller.clearCreateRequest(requestToken);
    } catch {
      // The scoped adapter remains authoritative. A stale token is simply
      // abandoned when its context can no longer be proven current.
    }
    requestToken = null;
  };

  const loadHistory = ({ more = false } = {}) => {
    if (!isCurrent()) return Promise.resolve(false);
    if (historyInFlight) return historyInFlight;
    if (more && state.nextBeforeVersion === null) return Promise.resolve(false);

    const beforeVersion = more ? state.nextBeforeVersion : null;
    const sequence = historySequence + 1;
    historySequence = sequence;
    publish({ historyState: 'loading', historyError: '' });

    historyInFlight = controller.list({ beforeVersion, limit: 20 })
      .then(result => {
        if (!isCurrent() || sequence !== historySequence) return false;
        const history = validateHistory(more
          ? [...state.history, ...result.exports]
          : [...result.exports]);
        publish({
          historyState: 'ready',
          history,
          nextBeforeVersion: result.nextBeforeVersion,
          historyError: '',
          historyReconciled: true,
        });
        return true;
      })
      .catch(error => {
        if (!isCurrent() || sequence !== historySequence) return false;
        publish({
          historyState: 'error',
          historyError: payrollExportUiErrorMessage(error),
          historyReconciled: false,
        });
        return false;
      })
      .finally(() => {
        historyInFlight = null;
      });

    return historyInFlight;
  };

  const completeCreate = async (retry) => {
    if (!isCurrent() || createInFlight) return false;
    if (!requestToken) return false;
    const submittedToken = requestToken;
    publish({
      freshCreateConfirmation: false,
      createState: retry ? 'retrying' : 'creating',
      createMessage: '',
      canRetryCreate: false,
    });

    createInFlight = controller.create(submittedToken, { retry })
      .then(async result => {
        if (!isCurrent() || requestToken !== submittedToken) return false;
        clearRequestToken();
        if (result.state === 'no_data') {
          publish({
            createState: 'no_data',
            createMessage: 'No fully approved payroll records were available for this week. No snapshot or CSV was created.',
            canRetryCreate: false,
          });
          return true;
        }

        publish({
          createState: 'ready',
          createMessage: `Payroll snapshot version ${result.version} was created and validated.`,
          canRetryCreate: false,
          selectedExportId: result.exportId,
          selectedSnapshot: result,
          snapshotState: 'ready',
          snapshotError: '',
        });
        await loadHistory();
        return true;
      })
      .catch(error => {
        if (!isCurrent() || requestToken !== submittedToken) return false;
        if (error?.code === 'NETWORK_UNCERTAIN') {
          publish({
            createState: 'uncertain',
            createMessage: 'The server outcome is uncertain and a snapshot may already exist. Retry only with the retained original request token.',
            canRetryCreate: true,
          });
          return false;
        }
        clearRequestToken();
        publish({
          createState: 'error',
          createMessage: payrollExportUiErrorMessage(error),
          canRetryCreate: false,
        });
        return false;
      })
      .finally(() => {
        createInFlight = null;
      });

    return createInFlight;
  };

  const session = {
    getState: () => state,

    subscribe(listener) {
      if (typeof listener !== 'function') throw new Error('A payroll state listener is required.');
      listeners.add(listener);
      listener(state);
      return () => {
        listeners.delete(listener);
        queueMicrotask(() => {
          if (listeners.size === 0) session.dispose();
        });
      };
    },

    loadHistory,

    requestFreshCreate() {
      if (
        !isCurrent()
        || createInFlight
        || requestToken
        || state.historyState !== 'ready'
        || !state.historyReconciled
      ) return false;
      publish({ freshCreateConfirmation: true, createMessage: '' });
      return true;
    },

    cancelFreshCreate() {
      if (!createInFlight) publish({ freshCreateConfirmation: false });
    },

    confirmFreshCreate() {
      if (
        !isCurrent()
        || !state.freshCreateConfirmation
        || !state.historyReconciled
        || state.historyState !== 'ready'
        || createInFlight
        || requestToken
      ) return Promise.resolve(false);
      requestToken = controller.prepareCreate();
      return completeCreate(false);
    },

    retryCreate() {
      if (!state.canRetryCreate || state.createState !== 'uncertain' || !requestToken) {
        return Promise.resolve(false);
      }
      return completeCreate(true);
    },

    selectExport(exportId) {
      if (!isCurrent()) return Promise.resolve(false);
      const item = state.history.find(candidate => candidate.exportId === exportId);
      if (!item) return Promise.resolve(false);
      const sequence = snapshotSequence + 1;
      snapshotSequence = sequence;
      publish({
        selectedExportId: exportId,
        selectedSnapshot: null,
        snapshotState: 'loading',
        snapshotError: '',
      });
      return controller.get(exportId)
        .then(snapshot => {
          if (!isCurrent() || sequence !== snapshotSequence) return false;
          publish({
            selectedExportId: exportId,
            selectedSnapshot: snapshot,
            snapshotState: 'ready',
            snapshotError: '',
          });
          return true;
        })
        .catch(error => {
          if (!isCurrent() || sequence !== snapshotSequence) return false;
          publish({
            selectedExportId: exportId,
            selectedSnapshot: null,
            snapshotState: 'error',
            snapshotError: payrollExportUiErrorMessage(error),
          });
          return false;
        });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      historySequence += 1;
      snapshotSequence += 1;
      clearRequestToken();
      state = initialState();
      listeners.clear();
    },
  };

  return Object.freeze(session);
}
