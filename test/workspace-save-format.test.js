/**
 * Format-on-save is a Luogu Markdown feature. It must not rewrite source files
 * such as .cpp/.json/.txt that the file tree happens to allow opening.
 */
const test = require('node:test');
const assert = require('node:assert');
const { LuoguWorkspace } = require('../src/luogu-workspace.js');

function harness({ saveAs = '/proj/out.md' } = {}) {
  const writes = [];
  const formatted = [];
  const state = { live: '' };
  const editor = {
    workspace: null,
    docName: 'untitled.md',
    getContent: () => state.live,
    setContent: (value) => { state.live = value; },
    linter: {
      formatSpacing(text) {
        formatted.push(text);
        return text.replace('return 0;', 'return 0;。');
      },
    },
  };
  const fs = {
    writeTextFile: async (path, content) => { writes.push({ path, content }); },
    saveAs: async () => saveAs,
  };
  const ws = new LuoguWorkspace(editor, fs);
  editor.workspace = ws;
  ws.enabled = true;
  ws.formatOnSave = true;
  ws.render = async () => {};
  ws.renderTabs = () => {};
  ws._markDirtyInTree = () => {};
  ws._toast = () => {};
  ws._setSaveStatus = () => {};
  ws._pushRecent = () => {};
  ws._scheduleAutoSave = () => {};
  return { ws, editor, state, writes, formatted };
}

test('saving a .cpp from the workspace does not run the Markdown formatter', async () => {
  const { ws, state, writes, formatted } = harness();
  const source = 'int main() {\n  return 0;\n}\n';
  const d = { path: '/proj/main.cpp', name: 'main.cpp', content: source, dirty: true };
  state.live = source;
  ws.docs = [d];
  ws.active = 0;

  assert.strictEqual(await ws.saveIndex(0), true);
  assert.deepStrictEqual(formatted, [], 'the Markdown formatter must not be called');
  assert.strictEqual(writes[0].content, source);
  assert.strictEqual(d.content, source);
  assert.strictEqual(d.dirty, false);
});

test('saving a .md still applies the Luogu formatter', async () => {
  const { ws, state, writes, formatted } = harness();
  const source = '用C++写题解。\n';
  const d = { path: '/proj/answer.md', name: 'answer.md', content: source, dirty: true };
  state.live = source;
  ws.docs = [d];
  ws.active = 0;

  await ws.saveIndex(0);
  assert.strictEqual(formatted.length, 1);
  assert.strictEqual(writes[0].content, formatted[0]);
  assert.strictEqual(d.dirty, false);
  assert.strictEqual(state.live, writes[0].content, 'the editor gets the formatted content');
});

test('a new .cpp target is not formatted based on the untitled .md draft name', async () => {
  const { ws, state, writes, formatted } = harness({ saveAs: '/proj/main.cpp' });
  const source = 'int main() { return 0; }\n';
  const d = { path: null, name: '未命名.md', content: source, dirty: true };
  state.live = source;
  ws.docs = [d];
  ws.active = 0;

  await ws.saveIndex(0);
  assert.deepStrictEqual(formatted, []);
  assert.strictEqual(writes[0].path, '/proj/main.cpp');
  assert.strictEqual(writes[0].content, source);
  assert.strictEqual(d.path, '/proj/main.cpp');
  assert.strictEqual(d.name, 'main.cpp');
});
