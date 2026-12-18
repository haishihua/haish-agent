import test from 'node:test';
import assert from 'node:assert/strict';
import { composeEditedMessage } from '../../../src/features/chat/model/edit-message-content.js';
import { injectedSkillName, stripInjectedSkillInstruction } from '../../../src/core/message-text.js';

const skills = [
  { name: 'esx', description: 'Analyze requirements' },
  { name: 'settings-manager', description: 'Manage settings' },
];

test('edit resend keeps a selected skill in the transport prefix', () => {
  assert.equal(
    composeEditedMessage({ draft: '需求id=20525', selectedSkillName: 'settings-manager', skills }),
    'Use the settings-manager skill.\n需求id=20525',
  );
  assert.equal(
    composeEditedMessage({
      draft: '需求id=20525',
      references: ['/tmp/spec.md'],
      selectedSkillName: 'esx',
      skills,
    }),
    'Use the esx skill.\n/tmp/spec.md\n需求id=20525',
    'path references stay in front of the prompt just like the composer',
  );
});

test('edit resend accepts a typed /skill invocation without selecting the menu item', () => {
  assert.equal(
    composeEditedMessage({ draft: '/esx 需求id=20525', skills }),
    'Use the esx skill.\n需求id=20525',
  );
  assert.equal(
    composeEditedMessage({
      draft: '/settings-manager 打开设置',
      references: ['/tmp/spec.md'],
      skills,
    }),
    'Use the settings-manager skill.\n/tmp/spec.md\n打开设置',
  );
  assert.equal(
    composeEditedMessage({ draft: '/unknown 原样发送', skills }),
    '/unknown 原样发送',
    'unknown slash text must stay ordinary message text',
  );
});

test('edit resend restores and preserves an existing injected skill prefix', () => {
  const text = 'Use the esx skill.\n需求id=20525';
  assert.equal(injectedSkillName(text), 'esx');
  assert.equal(stripInjectedSkillInstruction(text), '需求id=20525');
  assert.equal(injectedSkillName('普通消息'), '');
  assert.equal(
    composeEditedMessage({ draft: '需求id=20525', selectedSkillName: injectedSkillName(text), skills }),
    text,
  );
  assert.equal(
    composeEditedMessage({ draft: '普通消息', skills }),
    '普通消息',
  );
});
