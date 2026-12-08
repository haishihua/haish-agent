/**
 * 「现在能不能发」只有这一份判据。
 *
 * 以前它散成三份：ChatComposer 里的 sendBlockedReason（提示文案）、SendControls 里
 * 两个提交按钮各自的 disabled 长表达式。加一个阻塞条件要三处同改，漏一处就会出现
 * 「按钮可点、提交立刻 return」，或者反过来「按钮灰着、回车其实能发」。
 *
 * 主发送（runtimeInput = false）和运行中纠偏（runtimeInput = true）的条件确实不同，
 * 但那是语义差异、不是 UI 差异，所以也收在这里，而不是留给调用方各写一遍：
 * - 普通发送携带点击时的配置，由服务端校验；不等待偏好配置保存。
 * - Goal 命令保留配置就绪门禁。
 * - 运行中纠偏复用当前任务，只额外检查上一笔纠偏是否仍在途。
 * 组件层只保留界面差异（图标、aria 文案、tooltip 的挂载）。
 */
const AGENT_DISABLED_REASON = 'This Agent is disabled. Select an enabled Agent before starting.';

export function resolveSendGate({
  disabled = false,
  waitingForSend = false,
  goalPending = false,
  canSubmitPayload = false,
  configReady = true,
  selectionDisabled = false,
  modelConfigError = '',
  goal = null,
  runtimeInput = false,
  runtimeInputPending = false,
} = {}) {
  // 只敲了 /goal、还没写任务描述时不会真的调模型，所以这一下不校验模型路由。
  const needsModelRoute = Boolean(goal?.prompt);
  const blockedReason = (needsModelRoute && modelConfigError)
    || (goal && selectionDisabled ? AGENT_DISABLED_REASON : '');
  // 普通发送不被配置持久化阻塞；Goal 仍使用专用的配置预检。
  const blocked = disabled || waitingForSend || goalPending || !canSubmitPayload
    || (runtimeInput ? runtimeInputPending : (Boolean(goal) && (!configReady || Boolean(blockedReason))));
  return { canSend: !blocked, blockedReason };
}
