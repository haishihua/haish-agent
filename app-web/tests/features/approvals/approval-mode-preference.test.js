import test from 'node:test';
import assert from 'node:assert/strict';
import {
  APPROVAL_MODE_PREFERENCE_KEY,
  approvalModePreferenceKey,
  readApprovalModePreference,
  resolveDraftApprovalMode,
  writeApprovalModePreference,
} from '../../../src/core/approval-mode-preference.js';

function memoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key) {
      return data.has(key) ? data.get(key) : null;
    },
    setItem(key, value) {
      data.set(key, String(value));
    },
  };
}

test('an explicit pick is remembered per owner and read back as a starting mode', () => {
  const storage = memoryStorage();
  assert.equal(readApprovalModePreference(storage, 'owner-a'), null);
  assert.equal(writeApprovalModePreference(storage, 'owner-a', 'full'), true);
  assert.equal(readApprovalModePreference(storage, 'owner-a'), 'full');
  assert.equal(readApprovalModePreference(storage, 'owner-b'), null, 'another owner keeps its own default');
  assert.equal(writeApprovalModePreference(storage, 'owner-b', 'strict'), true);
  assert.equal(readApprovalModePreference(storage, 'owner-a'), 'full');
  assert.equal(readApprovalModePreference(storage, 'owner-b'), 'strict');
  assert.equal(
    [...storage.data.keys()].every((key) => key.startsWith(`${APPROVAL_MODE_PREFERENCE_KEY}:`)),
    true,
  );
});

test('unknown values and unusable owners are treated as "nothing saved"', () => {
  const storage = memoryStorage();
  assert.equal(writeApprovalModePreference(storage, 'owner', 'everything'), false, 'rejects unknown modes');
  assert.equal(storage.data.size, 0);
  assert.equal(readApprovalModePreference(storage, ''), null);
  assert.equal(writeApprovalModePreference(storage, '', 'full'), false);
  assert.equal(approvalModePreferenceKey(''), '');
  assert.equal(readApprovalModePreference(null, 'owner'), null);
});

test('only a chat that does not exist on the server inherits the remembered pick', () => {
  const storage = memoryStorage();
  writeApprovalModePreference(storage, 'owner', 'full');
  assert.equal(resolveDraftApprovalMode(true, storage, 'owner'), 'full', 'a new chat starts where the user left off');
  assert.equal(
    resolveDraftApprovalMode(false, storage, 'owner'),
    null,
    'an existing conversation reads its own stored mode',
  );
  assert.equal(resolveDraftApprovalMode(true, storage, 'other-owner'), null);
  assert.equal(resolveDraftApprovalMode(true, null, 'owner'), null);
});

test('a corrupted or unavailable store never breaks the picker', () => {
  const original = console.warn;
  console.warn = () => {};
  try {
    const corrupted = memoryStorage({ [approvalModePreferenceKey('owner')]: 'FULL ACCESS' });
    assert.equal(readApprovalModePreference(corrupted, 'owner'), null);
    const throwing = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      },
    };
    assert.equal(readApprovalModePreference(throwing, 'owner'), null);
    assert.equal(writeApprovalModePreference(throwing, 'owner', 'smart'), false);
  } finally {
    console.warn = original;
  }
});
