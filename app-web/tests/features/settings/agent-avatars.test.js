import test from 'node:test';
import assert from 'node:assert/strict';
import { botAvatarShapes } from 'bot-avatars';
import { AGENT_AVATARS, agentAvatarIdFor } from '../../../src/shared/lib/agent-avatars.js';

test('picker offers all 18 supported bots exactly once', () => {
  assert.equal(AGENT_AVATARS.length, 18);
  assert.deepEqual([...AGENT_AVATARS].sort(), Object.keys(botAvatarShapes).sort());
});

test('legacy preferences fall back to stable defaults', () => {
  assert.equal(agentAvatarIdFor('preset.general', {}), 'droid');
  const fallback = agentAvatarIdFor('custom.a', {});
  assert.ok(AGENT_AVATARS.includes(fallback));
  assert.equal(agentAvatarIdFor('custom.a', { 'custom.a': 'penguin-01' }), fallback);
});

test('every bot can override a preset, persist and reload without changing another agent', async t => {
  const previous = globalThis.window;
  let raw = JSON.stringify({ other: 'star', legacy: 'penguin-42' });
  globalThis.window = { localStorage: { getItem: () => raw, setItem: (_, value) => { raw = value; } } };
  t.after(() => { globalThis.window = previous; });
  const avatars = await import('../../../src/shared/lib/agent-avatars.js?selection');
  for (const type of AGENT_AVATARS) {
    avatars.saveAgentAvatar('preset.general', type);
    assert.deepEqual(JSON.parse(raw), { other: 'star', 'preset.general': type });
  }
  const reloaded = await import('../../../src/shared/lib/agent-avatars.js?reload');
  assert.equal(reloaded.agentAvatarIdFor('preset.general'), 'puddle');
});
