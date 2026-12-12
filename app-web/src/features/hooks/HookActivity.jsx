import React from 'react';
import { Ban, Check, CircleAlert, CircleHelp, Clock, History, LoaderCircle, SkipForward, TimerOff, Webhook } from 'lucide-react';
import { uiFormat, useLocale } from '../../shared/lib/locale.js';
import { groupHookHistory, hookStatus, relativeRunTime, runDuration } from './hook-runs.js';
import './hook-activity.css';

const states = {
  approval: [Clock, 'Awaiting approval'],
  running: [LoaderCircle, 'Running'],
  completed: [Check, 'Completed'],
  error: [CircleAlert, 'Failed'],
  timeout: [TimerOff, 'Timed out'],
  skipped: [SkipForward, 'Skipped'],
  dropped: [CircleAlert, 'Dropped'],
  denied: [Ban, 'Tool blocked'],
  unknown: [CircleHelp, 'Result unknown'],
};

function StateIcon({ status, label }) {
  const [Icon] = states[status] || states.unknown;
  return <Icon className="hook-state-icon" data-status={status} size={14}
    role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} />;
}

export function ChatHookButton({ runs, expanded, onToggle }) {
  const { t } = useLocale();
  const status = hookStatus(runs);
  const label = `${t('Hooks')} · ${runs.length} · ${t(states[status][1])}`;
  return <button type="button" className="chat-timeline-collapsed chat-hook-toggle" aria-label={label}
    aria-expanded={expanded} onClick={onToggle}>
    <Webhook aria-hidden="true" size={14} />{runs.length}<StateIcon status={status} />
  </button>;
}

export function HookHistoryButton({ name, latest, loading, error, disabled, onClick }) {
  const { locale, t } = useLocale();
  const status = latest && (states[latest.status] || states.unknown);
  const label = `${t('Run history')} · ${name}`;
  const detail = latest ? `${t(status[1])} · ${new Date(latest.started_at).toLocaleString(locale)}`
    : t(error ? 'Hook history unavailable' : loading ? 'Loading…' : 'No runs yet.');
  return <button type="button" className="hook-history-trigger" aria-label={`${label} · ${detail}`}
    aria-haspopup="dialog" disabled={disabled} onClick={onClick}>
    {latest && <><StateIcon status={latest.status} />
      <time dateTime={latest.started_at}>{relativeRunTime(latest.started_at, locale)}</time></>}
    {error && <StateIcon status="unknown" />}
    <History size={15} aria-hidden="true" />
  </button>;
}

function outcome(run, t) {
  if (run.status === 'dropped') return t('Hook queue unavailable');
  if (run.reason_code === 'command_not_found') return t('Hook command not found');
  if (run.reason_code === 'permission_denied') return t('Permission denied for hook command');
  if (run.reason_code === 'invalid_decision') return t('Invalid hook decision');
  if (run.status === 'error' && Number.isInteger(run.returncode)) {
    return uiFormat('Exit code {code}', { code: run.returncode });
  }
  if (run.status === 'error') return t('Could not run hook');
  if (run.status === 'skipped') return t('Approval denied or unavailable');
  return '';
}

export function HookHistoryList({ runs }) {
  const { locale, t } = useLocale();
  const date = new Intl.DateTimeFormat(locale, { dateStyle: 'short' });
  const time = new Intl.DateTimeFormat(locale, { timeStyle: 'medium' });
  return <div className="hook-history-list">
    {groupHookHistory(runs).map(group => {
      const first = group.runs[0];
      const title = first.conversation_title || t('Untitled conversation');
      return <section key={first.event_id} className="hook-history-group">
        <div className="hook-history-heading">
          <h3>{title}</h3><span>{date.format(new Date(first.started_at))}</span>
        </div>
        <ul className="hook-run-list" aria-label={title}>
          {group.runs.map(run => {
            const status = t((states[run.status] || states.unknown)[1]);
            const completed = run.status === 'completed';
            return <li key={run.event_id} className="hook-history-row">
              <StateIcon status={run.status} label={completed ? status : undefined} />
              <time dateTime={run.started_at}>{time.format(new Date(run.started_at))}</time>
              {!completed && <span className="hook-history-result">{[status, outcome(run, t)].filter(Boolean).join(' · ')}</span>}
              {Number.isFinite(run.duration_ms) && <span className="hook-history-duration">{runDuration(run.duration_ms, locale)}</span>}
            </li>;
          })}
        </ul>
      </section>;
    })}
  </div>;
}

export function HookRunList({ runs }) {
  const { locale, t } = useLocale();
  return <ul className="hook-run-list" aria-label={t('Hooks')}>
    {runs.map(run => {
      const status = states[run.status] || states.unknown;
      const detail = outcome(run, t);
      return <li key={`${run.event_id}:${run.hook_id}`} className="hook-run-entry">
        <div className="hook-run-heading"><strong>{run.hook_id}</strong>
          <span className="hook-run-state"><StateIcon status={run.status} />{t(status[1])}</span>
        </div>
        <div className="hook-run-meta">
          <span>{[run.event_type, run.tool_name].filter(Boolean).join(' · ')}</span>
          {Number.isFinite(run.duration_ms) && <span>{runDuration(run.duration_ms, locale)}</span>}
        </div>
        {detail && <div className="hook-run-detail">{detail}</div>}
      </li>;
    })}
  </ul>;
}
