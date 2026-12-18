// 文本块 / 思考块的开启 - 追加 - 关闭：只管“模型在说什么”，不碰工具与工作流。
// 纯函数：状态全部经 scope 传入，这里不持有任何模块级状态。

function thinkingState(run, loopIndex) {
  return {
    ...run,
    stage: 'in_progress',
    loopIndex,
    providerState: run.providerState ? { ...run.providerState, state: 'thinking' } : run.providerState,
  };
}

export function handleThinkingStarted(scope, event) {
  const { taskId, loopIndex, updateTaskById } = scope;
  updateTaskById(taskId, (run) => {
    // A plain delta already has the running/thinking projection from its start
    // event; avoid producing a second immutable task update per delta.
    if (event?.type === 'llm_thinking_delta'
      && run.stage === 'in_progress'
      && run.loopIndex === loopIndex
      && (!run.providerState || run.providerState.state === 'thinking')) {
      return run;
    }
    return thinkingState(run, loopIndex);
  });
}

export function handleThinkingCompleted(scope, _event) {
  const { taskId, updateTaskById } = scope;
  updateTaskById(taskId, (run) => ({
    ...run,
    providerState: run.providerState ? { ...run.providerState, state: 'ready' } : run.providerState,
  }));
}

export function handleAnswerDelta(scope, event) {
  const {
    taskId,
    loopIndex,
    updateTaskById,
    getTaskById,
    chatFinalizedTaskIdsRef,
    setRuntimeAnswerBuffer,
    readRuntimeAnswerBuffer,
    appendAnswerDelta,
    eventDeltaText,
    isTerminalTaskStatus,
  } = scope;
  if (chatFinalizedTaskIdsRef.current.has(taskId) || getTaskById(taskId)?.serverFinished) return;
  setRuntimeAnswerBuffer(appendAnswerDelta(
    readRuntimeAnswerBuffer(),
    eventDeltaText(event)
  ));
  updateTaskById(taskId, (run) => ({
    ...run,
    status: isTerminalTaskStatus(run.status) ? run.status : 'running',
    stage: 'in_progress',
    answerText: readRuntimeAnswerBuffer(),
    chatStreamText: run.chatStreamText,
    loopIndex,
  }));
}

export function handleFinalAnswer(scope, event) {
  const {
    taskId,
    ownerConvId,
    loopIndex,
    updateTaskById,
    readRuntimeAnswerBuffer,
    setRuntimeAnswerBuffer,
    isChatRunTask,
    chatFinalizedTaskIdsRef,
    isTerminalTaskStatus,
    toDisplayText,
  } = scope;
  const finalAnswerText = toDisplayText(
    event.content
    ?? event.answer_text
    ?? event.answer
    ?? event.final_answer
    ?? event.text
    ?? event.message
    ?? readRuntimeAnswerBuffer()
  );
  setRuntimeAnswerBuffer(finalAnswerText || readRuntimeAnswerBuffer());
  // 只有「纯对话运行」才在 final_answer 封板：它的流到此就只剩 run_finished。
  // 工作流（bot）任务的 final_answer 是「某个 agent 节点」的收尾，后面还有
  // workflow_node_finished / edge_selected / 下一个节点，封板会把它们全部丢掉，
  // 画布和节点详情就会停在 Running 直到刷新。判定必须看执行模式而不是发起视图：
  // 从 Chat 用 /goal 发起的 Goal 任务 originViewMode 仍是 'chat'。
  if (isChatRunTask(taskId, ownerConvId)) {
    chatFinalizedTaskIdsRef.current.add(taskId);
    updateTaskById(taskId, (run) => ({
      ...run,
      stage: isTerminalTaskStatus(run.status) ? run.stage : 'check',
      loopIndex,
      answerText: readRuntimeAnswerBuffer(),
      providerState: run.providerState ? { ...run.providerState, state: 'completed' } : run.providerState,
    }));
    return;
  }
  updateTaskById(taskId, (run) => ({
    ...run,
    stage: 'check',
    loopIndex,
    answerText: readRuntimeAnswerBuffer(),
    providerState: run.providerState ? { ...run.providerState, state: 'completed' } : run.providerState,
  }));
}
