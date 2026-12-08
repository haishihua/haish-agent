import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuestExecutor } from '../../../src/features/tasks/hooks/task-stream/quest-execution.js';

for (const ready of [true, false]) {
  test(`existing conversation task checks environment: ${ready ? 'ready' : 'unavailable'}`, async () => {
    let checked = false;
    let continued = false;
    const ctx = {
      checkExecutionEnvironment: async (id) => {
        assert.equal(id, 'existing-conversation');
        checked = true;
        if (!ready) throw new Error('worker unavailable');
      },
      get providerOptions() { continued = true; throw new Error('reached execution config'); },
    };
    const execute = createQuestExecutor({ ctx, getRuntime: () => ({}) });
    await assert.rejects(execute({}, 'existing-conversation'), new RegExp(ready ? 'reached execution config' : 'worker unavailable'));
    assert.equal(checked, true);
    assert.equal(continued, ready);
  });
}
