import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import { History, Pause, Pencil, Play, Trash2 } from 'lucide-react';
import { ScheduleCard } from './ScheduleCard.jsx';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { AnimateDialog } from '../../../shared/ui/AnimateDialog.jsx';
import { Select, SelectTrigger, SelectValue, SelectContent, SelectItem } from '../../../shared/ui/settings-elements/ui/select.tsx';
import { ScheduleDateTimePicker } from './ScheduleDateTimePicker.jsx';
import { buildScheduleSpec, scheduleFields } from '../../../core/schedule.js';

function ScheduleForm({ job, initialMessage = '', busy, onSave, onCancel }) {
  useRemainingUiLocale();
  const [message, setMessage] = React.useState(job?.message || initialMessage);
  const [fields, setFields] = React.useState(() => scheduleFields(job?.schedule));
  const [error, setError] = React.useState('');
  // Explicit body portal: never inherit a hidden settings-page portal or the animated dialog's transform.
  const container = document.body;
  const kindId = React.useId();
  const timeId = React.useId();
  const change = (key) => (event) => setFields((previous) => ({ ...previous, [key]: event.target.value }));
  return <form className="schedule-form" onSubmit={(event) => {
    event.preventDefault();
    try {
      if (!message.trim()) throw new Error('Describe what the task should do.');
      const unchanged = job && JSON.stringify(fields) === JSON.stringify(scheduleFields(job.schedule));
      setError('');
      onSave({ message: message.trim(), ...(unchanged ? {} : { schedule: buildScheduleSpec(fields) }) });
    } catch (failure) { setError(failure.message); }
  }}>
    <label>{remainingUiText("What to do")}<textarea autoFocus required maxLength={20000} value={message} onChange={(event) => setMessage(event.target.value)} disabled={busy} /></label>
    <div className="schedule-field"><label htmlFor={kindId}>{remainingUiText("When")}</label>
      <Select value={fields.kind} onValueChange={(kind) => setFields((previous) => ({ ...previous, kind }))} disabled={busy}>
        <SelectTrigger id={kindId} className="schedule-select-trigger"><SelectValue /></SelectTrigger>
        <SelectContent container={container} className="schedule-select-menu">
          <SelectItem value="once">{remainingUiText("Once")}</SelectItem><SelectItem value="interval">{remainingUiText("Every N minutes")}</SelectItem><SelectItem value="cron">{remainingUiText("Cron")}</SelectItem>
        </SelectContent>
      </Select>
    </div>
    {fields.kind === 'once' && <div className="schedule-field"><label htmlFor={timeId}>{remainingUiText("Date and time (local)")}</label>
      <ScheduleDateTimePicker id={timeId} value={fields.at} onChange={(at) => setFields((previous) => ({ ...previous, at }))} disabled={busy} container={container} />
    </div>}
    {fields.kind === 'interval' && <label>{remainingUiText("Minutes")}<input type="number" min="1" max="525600" step="1" required value={fields.minutes} onChange={change('minutes')} disabled={busy} /></label>}
    {fields.kind === 'cron' && <>
      <label>{remainingUiText("Five-field cron")}<input required value={fields.expr} onChange={change('expr')} disabled={busy} placeholder="0 9 * * *" /></label>
      <label>{remainingUiText("IANA timezone")}<input required value={fields.timezone} onChange={change('timezone')} disabled={busy} placeholder="Asia/Shanghai" /></label>
    </>}
    {error && <ErrorState variant="inline" detail={remainingUiText(error)} />}
    <div className="schedule-actions"><button type="button" onClick={onCancel} disabled={busy}>{remainingUiText("Cancel")}</button><button type="submit" className="schedule-save" disabled={busy}>{busy ? remainingUiText("Saving…") : remainingUiText("Save task")}</button></div>
  </form>;
}

function RunHistory({ id, api, revision }) {
  useRemainingUiLocale();
  const [runs, setRuns] = React.useState([]);
  const [more, setMore] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const generation = React.useRef(0);
  React.useEffect(() => {
    const current = ++generation.current;
    // An offset belongs to this first-page snapshot, never to a refreshed history.
    setRuns([]); setMore(false); setError(''); setBusy(true);
    api.runs(id).then((rows) => {
      if (current === generation.current) { setRuns(rows); setMore(rows.length === 50); }
    }).catch((failure) => { if (current === generation.current) setError(failure.message); }).finally(() => { if (current === generation.current) setBusy(false); });
    return () => { generation.current += 1; };
  }, [id, api, revision]);
  async function loadMore() {
    if (busy || !more) return;
    const current = generation.current;
    setBusy(true);
    try {
      const rows = await api.runs(id, runs.length);
      if (current === generation.current) { setRuns((previous) => [...previous, ...rows]); setMore(rows.length === 50); setError(''); }
    } catch (failure) { if (current === generation.current) setError(failure.message); }
    finally { if (current === generation.current) setBusy(false); }
  }
  return <div className="schedule-history" aria-label={remainingUiText("Run history")}>
    {error && <ErrorState variant="inline" detail={remainingUiText(error)} />}
    {!runs.length && <p>{busy ? remainingUiText("Loading…") : remainingUiText("No runs yet.")}</p>}
    {runs.map((run) => <div key={run.id}><time>{new Date(run.scheduled_at).toLocaleString()}</time> · {run.status}{run.reason && <p>{run.reason}</p>}</div>)}
    {more && <button type="button" disabled={busy} onClick={loadMore}>{remainingUiText("Load more")}</button>}
  </div>;
}

export function ScheduleDialog({ state, api, ensureConversation }) {
  useRemainingUiLocale();
  const request = state.dialog;
  const [editing, setEditing] = React.useState(null);
  const [historyId, setHistoryId] = React.useState('');
  const [deleteId, setDeleteId] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [savedAt, setSavedAt] = React.useState(0);
  // Stable binding survives the draft's real-id handoff, even when POST fails.
  const boundId = React.useRef(null);
  const close = () => state.setDialog(null);
  const jobs = state.items.filter((job) => job.conversation_id === request.conversationId);
  React.useEffect(() => {
    if (!savedAt) return;
    const timer = window.setTimeout(() => setSavedAt(0), 2500);
    return () => window.clearTimeout(timer);
  }, [savedAt]);
  async function action(work) {
    if (busy) return;
    setBusy(true); setError('');
    try { await work(); } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  async function save(payload) {
    await action(async () => {
      if (editing) {
        state.upsert(await api.update(editing.id, payload));
        setEditing(null);
        // Closing the form is invisible feedback on its own; confirm the edit landed.
        setSavedAt(Date.now());
      } else {
        if (!boundId.current) boundId.current = await ensureConversation(payload.message, request.conversationId);
        await state.configSync.flush(boundId.current, request.scopeId);
        const job = await api.create({ ...payload, conversation_id: boundId.current });
        state.upsert(job);
        close();
      }
    });
  }
  return <AnimateDialog open className={`schedule-dialog${request.mode === 'manage' && !editing ? ' schedule-manage-dialog' : ''}`} title={request.mode === 'create' ? remainingUiText("Schedule task") : remainingUiText("Scheduled tasks")} busy={busy} onClose={close}
    description={remainingUiText("Runs in this conversation. Keep Haish open.")}>
    <div className="schedule-dialog-body">
      {(error || state.error) && <ErrorState variant="inline" detail={remainingUiText(error || state.error)} />}
      {savedAt > 0 && !error && !state.error && <p className="schedule-saved" role="status">{remainingUiText("Task saved.")}</p>}
      {request.mode === 'create' || editing ? <ScheduleForm key={editing?.id || 'new'} job={editing} initialMessage={request.message} busy={busy} onSave={save} onCancel={editing ? () => setEditing(null) : close} /> : <>
        {state.loading && <p role="status">{remainingUiText("Loading…")}</p>}
        {!state.loading && !jobs.length && <p>{remainingUiText("No scheduled tasks in this conversation.")}</p>}
        {jobs.map((job) => <ScheduleCard job={job} key={job.id}>
          <div className="schedule-actions schedule-card-actions">
            <button type="button" className="schedule-edit" disabled={busy} onClick={() => setEditing(job)}><Pencil size={18} aria-hidden="true" />{remainingUiText("Edit")}</button>
            <button type="button" disabled={busy || job.state === 'completed'} onClick={() => action(async () => state.upsert(await (job.state === 'paused' ? api.resume(job.id) : api.pause(job.id))))}>{job.state === 'paused' ? <Play size={18} aria-hidden="true" /> : <Pause size={18} aria-hidden="true" />}{job.state === 'paused' ? remainingUiText("Resume") : remainingUiText("Pause")}</button>
            <button type="button" disabled={busy} aria-expanded={historyId === job.id} onClick={() => setHistoryId(historyId === job.id ? '' : job.id)}><History size={18} aria-hidden="true" />{remainingUiText("History")}</button>
            <button type="button" className="schedule-danger" disabled={busy} aria-expanded={deleteId === job.id} onClick={() => setDeleteId(job.id)}><Trash2 size={18} aria-hidden="true" />{remainingUiText("Delete")}</button>
          </div>
          {deleteId === job.id && <div className="schedule-delete" role="status">
            <p>{remainingUiText("Delete this task and its run history? An already running task will not be stopped.")}</p>
            <button type="button" disabled={busy} onClick={() => setDeleteId('')}>{remainingUiText("Cancel")}</button>
            <button type="button" className="schedule-danger" disabled={busy} onClick={() => action(async () => { await api.remove(job.id); state.remove(job.id); setDeleteId(''); })}>{remainingUiText("Confirm delete")}</button>
          </div>}
          {historyId === job.id && <RunHistory id={job.id} api={api} revision={`${job.last_run?.id}:${job.last_run?.status}`} />}
        </ScheduleCard>)}
        <div className="schedule-actions schedule-dialog-footer"><button type="button" disabled={busy} onClick={close}>{remainingUiText("Close")}</button></div>
      </>}
    </div>
  </AnimateDialog>;
}
