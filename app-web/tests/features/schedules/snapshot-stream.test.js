import test from 'node:test';
import assert from 'node:assert/strict';
import { applyScheduleEvent } from '../../../src/core/schedule.js';
import { deferred, scheduleHookHarness } from './hook-harness.js';

function fixture() {
  const requests = [], runtime = [], recovered = [];
  let emit, stopped = false;
  const listeners = new Map();
  const api = { list: () => { const request = deferred(); requests.push(request); return request.promise; } };
  const hook = scheduleHookHarness('../../../src/features/schedules/hooks/useSchedules.js', 'useSchedulesState', {
    api,
    subscribe: (callback) => { emit = callback; return () => { stopped = true; }; },
    onRuntimeEvent: (event) => runtime.push(event),
    onRecover: async (job) => recovered.push(job),
  }, { applyScheduleEvent, CustomEvent, window: {
    dispatchEvent: event => listeners.get(event.type)?.(event),
    addEventListener: (name, handler) => listeners.set(name, handler),
    removeEventListener: (name) => listeners.delete(name),
  } });
  return { hook, requests, runtime, recovered, listeners, emit: (message) => emit(message), focus: () => listeners.get('focus')(), get stopped() { return stopped; } };
}
test('child status uses the existing subscription without schedule or task updates', () => {
  const f = fixture();
  const updates = [];
  f.listeners.set('haish:child-agents', e => updates.push(e.detail));
  const event = { action: 'child_agents', conversation_id: 'owner', task_id: 't', agents: [] };
  f.emit({ type: 'schedule.event', event });
  assert.deepEqual(updates, [event]);
  assert.equal(f.requests.length, 1);
  assert.equal(f.runtime.length, 0);
  f.emit({ type: 'schedule.resync' });
  assert.deepEqual(updates, [event, null]);
});
const job = { id: 's', conversation_id: 'owner', last_run: { id: 'r', task_id: 't', status: 'running' } };
test('only startup and resync recover live runs, never completed history or focus/task.end', async () => {
  const f = fixture();
  const snapshot = Array.from({ length: 20 }, (_, i) => ({ ...job, id: String(i), last_run: {
    task_id: String(i), status: ['running', 'queued'][i] || 'completed',
  } }));
  for (const type of ['startup', 'focus', 'task.end', 'schedule.resync']) {
    if (type === 'focus') f.focus();
    else if (type !== 'startup') f.emit({ type });
    f.requests.at(-1).resolve(snapshot);
    await f.hook.settle();
  }
  assert.deepEqual(f.recovered.map((item) => item.id), ['0', '1', '0', '1']);
  f.hook.unmount();
});

test('missing run does not poison the list; genuine list failures are retryable', async () => {
  const f = fixture();
  f.hook.update({ onRecover: async () => { throw new Error('Task not found.'); } });
  f.requests[0].resolve([job]);
  await f.hook.settle();
  assert.equal(f.hook.result.error, '');
  f.emit({ type: 'schedule.event', event: { conversation_id: 'owner', run: { ...job.last_run, status: 'failed', schedule_id: 's' } } });
  await f.hook.settle();
  assert.equal(f.hook.result.error, '');
  f.focus();
  f.requests[1].reject(new Error('offline'));
  await f.hook.settle();
  assert.equal(f.hook.result.error, 'offline');
  f.hook.result.retry();
  f.requests[2].resolve([job]);
  await f.hook.settle();
  assert.equal(f.hook.result.error, '');
  f.hook.unmount();
});

const delta = { type: 'task.event', schedule_id: 's', conversation_id: 'owner', event: { type: 'llm_answer_delta', delta: 'text' } };

for (const operation of ['create', 'update', 'remove']) test(`REST ${operation} invalidates a pending schedule snapshot`, async () => {
  const f = fixture();
  f.requests[0].resolve(operation === 'create' ? [] : [job]);
  await f.hook.settle();
  f.focus();
  const latest = operation === 'remove' ? [] : [{ ...job, state: operation === 'update' ? 'paused' : 'active' }];
  if (operation === 'remove') f.hook.result.remove(job.id);
  else f.hook.result.upsert(latest[0]);
  await f.hook.settle();
  assert.deepEqual(f.hook.result.items, latest);
  f.requests[1].resolve(operation === 'create' ? [] : [job]);
  await f.hook.settle();
  assert.deepEqual(f.hook.result.items, latest);
  assert.equal(f.requests.length, 3);
  f.requests[2].resolve(latest);
  await f.hook.settle();
  assert.deepEqual(f.hook.result.items, latest);
  f.hook.unmount();
});

test('effect replacement isolates old schedule requests and releases the previous subscription', async () => {
  const f = fixture();
  f.hook.result.upsert(job);
  await f.hook.settle();
  const replacement = deferred();
  let cleanups = 0;
  f.hook.update({ api: { list: () => replacement.promise }, subscribe: () => () => { cleanups += 1; } });
  assert.equal(f.stopped, true);
  f.requests[0].resolve([]);
  await f.hook.settle();
  assert.deepEqual(f.hook.result.items, [job]);
  const latest = [{ ...job, state: 'paused' }];
  replacement.resolve(latest);
  await f.hook.settle();
  assert.deepEqual(f.hook.result.items, latest);
  f.hook.unmount();
  assert.equal(cleanups, 1);
});

test('missing desktop bridge permits mounting and cleanup', async () => {
  const listeners = new Set();
  const hook = scheduleHookHarness('../../../src/features/schedules/hooks/useSchedules.js', 'useSchedulesState', {
    api: { list: async () => [] },
  }, { window: { addEventListener: (_, listener) => listeners.add(listener), removeEventListener: (_, listener) => listeners.delete(listener) } });
  await hook.settle();
  assert.equal(hook.result.loading, false);
  hook.unmount();
  assert.equal(listeners.size, 0);
});

test('scheduled content stream routes every delta without starving initial or focus list snapshots', async () => {
  const f = fixture();
  for (let i = 0; i < 200; i++) f.emit(delta);
  f.requests[0].resolve([job]);
  await f.hook.settle();
  assert.equal(f.requests.length, 1);
  assert.equal(f.hook.result.loading, false);
  assert.deepEqual(f.hook.result.items, [job]);
  assert.equal(f.runtime.length, 200);
  assert.equal(f.recovered.length, 1);
  f.focus();
  for (let i = 0; i < 200; i++) f.emit(delta);
  f.requests[1].resolve([job]);
  await f.hook.settle();
  assert.equal(f.requests.length, 2);
  assert.equal(f.runtime.length, 400);
  f.emit({ type: 'schedule.event', event: { action: 'unrelated' } });
  assert.equal(f.requests.length, 2);
  f.hook.unmount();
  assert.equal(f.stopped, true);
  f.emit(delta);
  assert.equal(f.runtime.length, 400);
});

for (const event of [
  { action: 'created', schedule: job },
  { action: 'updated', schedule: { ...job, state: 'paused' } },
  { action: 'deleted', schedule_id: 's' },
  { run: { id: 'r', schedule_id: 's', status: 'running' }, conversation_id: 'owner' },
  { run: { id: 'r', schedule_id: 's', task_id: 't', status: 'failed' }, conversation_id: 'owner' },
]) test(`schedule metadata invalidates a pending snapshot: ${event.action || event.run.status}`, async () => {
  const f = fixture();
  f.emit({ type: 'schedule.event', event });
  f.requests[0].resolve([]);
  await f.hook.settle();
  assert.equal(f.requests.length, 2);
  assert.equal(f.hook.result.loading, true);
  f.emit(delta);
  const latest = event.action === 'deleted' ? [] : [event.schedule || { ...job, last_run: event.run }];
  f.requests[1].resolve(latest);
  await f.hook.settle();
  assert.deepEqual(f.hook.result.items, latest);
  assert.equal(f.hook.result.loading, false);
  assert.equal(f.runtime.length, 1);
  if (event.run?.status === 'failed') assert.ok(f.recovered.some((record) => record.last_run === event.run));
  f.hook.unmount();
});

for (const type of ['schedule.resync', 'task.end']) test(`${type} refresh wins over an older snapshot or failure`, async () => {
  const f = fixture();
  f.emit({ type, schedule_id: 's' });
  assert.equal(f.requests.length, 2);
  f.requests[0].reject(new Error('stale failure'));
  await f.hook.settle();
  assert.equal(f.hook.result.error, '');
  assert.equal(f.hook.result.loading, true);
  f.requests[1].resolve([job]);
  await f.hook.settle();
  assert.deepEqual(f.hook.result.items, [job]);
  assert.equal(f.hook.result.loading, false);
  f.hook.unmount();
});
