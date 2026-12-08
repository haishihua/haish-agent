import { translate as remainingUiText, useLocale as useRemainingUiLocale } from '../../../shared/lib/locale.js';
import React from 'react';
import { ChevronRight } from 'lucide-react';
import { ComputerUse } from '../../../shared/ui/agent-elements/ComputerUse.jsx';

export function BrowserToolDetail({ screenshot, url, code, stdout, stderr, error, taskId, running, failed: toolFailed, cancelled }) {
  useRemainingUiLocale();
  const [image, setImage] = React.useState(null);
  const [failed, setFailed] = React.useState(false);
  React.useEffect(() => {
    let active = true;
    setImage(null);
    setFailed(false);
    if (!screenshot) return undefined;
    const read = window.haish?.readToolScreenshot;
    if (!read || !taskId) { setFailed(true); return undefined; }
    read(screenshot, taskId).then((dataUrl) => {
      if (active) setImage({ screenshot, taskId, dataUrl });
    }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [screenshot, taskId]);
  const failureMessage = toolFailed ? error || remainingUiText('Browser action failed.') : '';
  const visibleStderr = typeof stderr === 'string' && stderr.trim() ? stderr : '';
  const emptyMessage = cancelled ? remainingUiText('Browser action cancelled.') : running ? remainingUiText('Running browser action…')
    : !code && !screenshot ? remainingUiText('No output returned.') : '';
  return <ComputerUse url={url}>
    {screenshot && (failed ? <p className="aui-browser-message" role="status">{remainingUiText("Screenshot unavailable. Tool output is available below.")}</p>
      : image?.screenshot === screenshot && image.taskId === taskId ? <img src={image.dataUrl} alt={remainingUiText('Browser capture from this tool call')} loading="lazy" onError={() => setFailed(true)} />
        : <p className="aui-browser-message" role="status">{remainingUiText("Loading screenshot…")}</p>)}
    <div className="aui-browser-details">
      {code && <details className="aui-browser-section" aria-label={remainingUiText("Browser code")}>
        <summary className="aui-browser-section-label"><ChevronRight size={12} className="aui-tool-chevron" aria-hidden="true" />{remainingUiText("Code")}</summary>
        <pre className="aui-browser-code" tabIndex={0}>{code}</pre>
      </details>}
      {stdout && <details className="aui-browser-section" aria-label={remainingUiText("Browser output")}>
        <summary className="aui-browser-section-label"><ChevronRight size={12} className="aui-tool-chevron" aria-hidden="true" />{remainingUiText("Output")}</summary>
        <pre className="aui-browser-output" tabIndex={0}>{stdout}</pre>
      </details>}
      {visibleStderr && <section className="aui-browser-section is-stderr" aria-label={remainingUiText("Browser standard error")}>
        <div className="aui-browser-section-label">{remainingUiText("Standard error")}</div>
        <pre className="aui-browser-output" tabIndex={0}>{visibleStderr}</pre>
      </section>}
      {failureMessage && <p className="aui-browser-result is-error" role="status">{failureMessage}</p>}
      {!stdout && !visibleStderr && !failureMessage && emptyMessage && <p className="aui-browser-result" role="status">{emptyMessage}</p>}
    </div>
  </ComputerUse>;
}
