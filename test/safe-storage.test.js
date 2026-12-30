const test = require('node:test');
const assert = require('node:assert');
const { LuoguEditorApp } = require('../src/editor.js');
const { LuoguWorkspace } = require('../src/luogu-workspace.js');

function withStorage(storage, fn) {
  const previous = global.localStorage;
  global.localStorage = storage;
  try { return fn(); } finally {
    if (previous === undefined) delete global.localStorage;
    else global.localStorage = previous;
  }
}

function editorHarness(content = 'draft') {
  const editor = Object.create(LuoguEditorApp.prototype);
  editor.getContent = () => content;
  return editor;
}

function workspaceHarness() {
  const editor = { getContent: () => '', _saveDraftNow: () => true };
  const workspace = new LuoguWorkspace(editor, null);
  workspace.enabled = true;
  workspace.webAutosave = true;
  workspace._toast = () => {};
  workspace._setWebSaveStatus = () => {};
  return workspace;
}

test('editor draft is not saved when storage cannot be read back', () => {
  withStorage({ setItem() {} }, () => {
    assert.strictEqual(editorHarness()._saveDraftNow({ updateStatus: false }), false);
  });
});

test('workspace snapshot is not saved when storage cannot be read back', () => {
  withStorage({ setItem() {} }, () => {
    assert.strictEqual(workspaceHarness()._storageSet('key', 'value'), false);
  });
});

test('readable writable storage confirms the editor draft', () => {
  const values = new Map();
  withStorage({
    getItem: (key) => values.has(key) ? values.get(key) : null,
    setItem: (key, value) => values.set(key, String(value)),
  }, () => {
    assert.strictEqual(editorHarness()._saveDraftNow({ updateStatus: false }), true);
    assert.strictEqual(values.get('luogu_editor_draft'), 'draft');
  });
});
