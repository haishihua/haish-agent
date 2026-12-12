import React from 'react';
import { ErrorState } from '../../../shared/ui/agent-elements/ErrorState.jsx';
import { translate, useLocale } from '../../../shared/lib/locale.js';

export function EarlierSteps({ task, onLoad }) {
  useLocale();
  const [busy, setBusy] = React.useState(false);
  const [failed, setFailed] = React.useState(false);
  const request = React.useRef(null);
  React.useEffect(() => () => request.current?.abort(), []);
  async function load(all) {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setFailed(false);
    try {
      await onLoad(task.conversationId, [task.taskId], { cursor: task.earlierCursor, all, signal: controller.signal });
    } catch {
      if (!controller.signal.aborted) setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  return <div className="chat-earlier-rows" aria-busy={busy}>
    {failed && <ErrorState variant="inline" title={translate('Could not load earlier steps.')} />}
    <button type="button" disabled={busy} onClick={() => load(false)}>{translate('Load earlier steps')}</button>
    <button type="button" disabled={busy} onClick={() => load(true)}>{translate('Load all steps')}</button>
  </div>;
}
