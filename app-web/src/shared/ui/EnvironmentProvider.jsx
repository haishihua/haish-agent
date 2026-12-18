import React from 'react';
import { apiFetch } from '../api/client.js';
import { API_BASE } from '../api/base.js';
import { JobProgress } from './agent-elements/JobProgress.jsx';
import { AnimateDialog } from './AnimateDialog.jsx';
import { CircleFadingArrowUp } from 'lucide-react';
import { translate as t, useLocale } from '../lib/locale.js';
import { environmentKey, needsEnvironmentAction } from '../lib/environment-key.js';

const EnvironmentContext = React.createContext(null);
export function EnvironmentProvider({ activeProject, onToast, children }) {
  useLocale();
  const [states, setStates] = React.useState({});
  const [dialog, setDialog] = React.useState(null);
  const [installError, setInstallError] = React.useState('');
  const [installBusy, setInstallBusy] = React.useState(false);
  const currentKey = React.useRef('');
  const currentProject = React.useRef(null);
  const currentProjectId = React.useRef('');
  const refs = React.useRef({});
  const polling = React.useRef(new Set());
  const toast = React.useRef(onToast); toast.current = onToast;
  const stateRef = React.useRef({});
  const setStatus = React.useCallback((key, status) => {
    stateRef.current = { ...stateRef.current, [key]: status };
    setStates(stateRef.current);
  }, []);
  const check = React.useCallback(async (project, notify = false, prompt = false) => {
    const key = environmentKey(project); if (!key) return { status: 'ready' };
    const previous = stateRef.current[key];
    if (previous?.status !== 'installing') setStatus(key, { status: 'checking' });
    const requestState = stateRef.current[key];
    if (notify && previous?.status !== 'installing') toast.current?.('info', t('Checking WSL environment…'));
    try {
      const response = await apiFetch(`${API_BASE}/api/projects/${encodeURIComponent(project.id || project.project_id)}/environment`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const status = await response.json();
      if (stateRef.current[key] !== requestState) return stateRef.current[key];
      setStatus(key, status);
      if (notify && currentKey.current === key && status.status === 'ready') toast.current?.('success', t('WSL environment ready'));
      if (prompt && currentKey.current === key && currentProjectId.current === (project.id || project.project_id) && status.status === 'unavailable') setDialog(project);
      return status;
    } catch (error) {
      if (stateRef.current[key] !== requestState) return stateRef.current[key];
      const status = { status: 'error', message: String(error?.message || error) }; setStatus(key, status);
      if (notify && currentKey.current === key) toast.current?.('error', status.message);
      return status;
    }
  }, [setStatus]);
  const activeKey = environmentKey(activeProject);
  const activeProjectId = activeProject?.id || activeProject?.project_id;
  currentKey.current = activeKey;
  currentProject.current = activeProject;
  currentProjectId.current = activeProjectId;
  React.useEffect(() => {
    setDialog(null);
    if (!activeKey || !activeProjectId) return;
    const project = currentProject.current;
    refs.current[activeKey] = project;
    if (stateRef.current[activeKey]?.status === 'installing') return;
    check(project, true, true);
  }, [activeKey, activeProjectId, check]);
  React.useEffect(() => {
    const timer = setInterval(() => {
      for (const [key, status] of Object.entries(stateRef.current)) {
        if (status.status === 'installing' && !status.starting && refs.current[key] && !polling.current.has(key)) {
          polling.current.add(key);
          check(refs.current[key]).then(next => {
            if (next.status === 'ready') toast.current?.('success', t('WSL environment ready'));
            if (next.status === 'error') toast.current?.('error', t('WSL environment installation failed'));
          }).finally(() => polling.current.delete(key));
        }
      }
    }, 2000);
    return () => clearInterval(timer);
  }, [check]);
  const open = React.useCallback(project => {
    const key = environmentKey(project);
    const status = stateRef.current[key] || { status: 'checking' };
    if (!key || status.status === 'installing') return;
    setInstallError('');
    if (status.status === 'unavailable' || status.status === 'error') setDialog(project);
    else check(project, true, true);
  }, [check]);
  const install = async () => {
    const project = dialog; const key = environmentKey(project);
    setInstallBusy(true); setInstallError('');
    const previous = stateRef.current[key];
    const pending = { status: 'installing', stage: 'download', progress: null, starting: true };
    setStatus(key, pending);
    try {
      const response = await apiFetch(`${API_BASE}/api/projects/${encodeURIComponent(project.id || project.project_id)}/environment/install`, { method: 'POST' });
      if (!response.ok) throw new Error(await response.text());
      const next = { ...(await response.json()), target: { kind: 'wsl', instance: key } };
      if (stateRef.current[key] === pending) setStatus(key, next);
      setDialog(current => current?.id === project.id ? null : current);
    } catch (error) {
      if (stateRef.current[key] === pending) setStatus(key, previous || { status: 'unavailable' });
      setInstallError(String(error?.message || error));
    } finally {
      setInstallBusy(false);
    }
  };
  const selected = dialog && states[environmentKey(dialog)];
  const value = React.useMemo(() => ({ states, open }), [states, open]);
  return <EnvironmentContext.Provider value={value}>{children}
    <AnimateDialog open={Boolean(dialog)} title={t('Prepare WSL environment')} onClose={() => setDialog(null)}
      description={selected?.status === 'error' ? `${t('Installation failed')}: ${selected.message}` : t('The following components will be installed in the selected WSL distribution:')}>
      <ul className="environment-install-list">
        <li>{t('Standalone Python 3.12 runtime')}</li>
        <li>{t('Haish worker and its Python dependencies')}</li>
      </ul>
      {installError ? <p role="alert">{installError}</p> : null}
      <div className="haish-dialog-actions">
        <button type="button" onClick={() => setDialog(null)}>{t('Cancel')}</button>
        <button type="button" className="primary" disabled={installBusy} onClick={install}>
          {t(installBusy ? 'Working…' : selected?.status === 'error' ? 'Retry' : 'Install')}
        </button>
      </div>
    </AnimateDialog>
  </EnvironmentContext.Provider>;
}
export function useEnvironment(project) {
  const context = React.useContext(EnvironmentContext);
  const key = environmentKey(project);
  return { key, status: key ? (context?.states[key] || { status: 'checking' }) : { status: 'ready' }, open: () => context?.open(project) };
}
export function EnvironmentIcon({ project }) {
  const { key, status, open } = useEnvironment(project);
  if (!key || !needsEnvironmentAction(status.status)) return null;
  return <button type="button" className="conversation-icon-btn environment-install-icon" aria-label={t('Prepare WSL environment')}
    title={t('Prepare WSL environment')} onKeyDown={event => event.stopPropagation()} onClick={event => { event.stopPropagation(); event.preventDefault(); open(); }}>
    <CircleFadingArrowUp size={16} aria-hidden="true" />
  </button>;
}
export function EnvironmentProgress() {
  const context = React.useContext(EnvironmentContext);
  const entries = Object.entries(context?.states || {}).filter(([, s]) => s.status === 'installing');
  if (!entries.length) return null;
  const stages = [{ name: t('Download'), weight: 3 }, { name: t('Install'), weight: 2 }, { name: t('Verify'), weight: 1 }];
  return entries.map(([name, state]) => {
    const index = { download: 0, install: 1, verify: 2 }[state.stage] ?? 0;
    const value = state.stage === 'install' && Number.isInteger(state.completed_steps) && state.total_steps
      ? `${state.completed_steps}/${state.total_steps}`
      : state.progress == null ? '…' : `${Math.round(state.progress * 100)}%`;
    return <div key={name} className="app-update-footer"><JobProgress title={t('Installing WSL dependencies')} stages={stages}
      stageIndex={index} stageProgress={state.progress ?? 0} indeterminate={state.progress == null} eta={value} /></div>;
  });
}
