/**
 * The web workspace save path must distinguish "saved" from "the user cancelled
 * the native save dialog". closeTab() trusts this result, so a false positive
 * silently drops unsaved content.
 */
const test = require('node:test');
const assert = require('node:assert');
const { LuoguWorkspace } = require('../src/luogu-workspace.js');

function harness({ saveResult, content = '编辑器里的新内容' }) {
  const calls = { saved: 0, rendered: 0 };
  const editor = {
    workspace: null,
    docName: '未命名.md',
    getContent: () => content,
    saveMarkdownFile: async () => {
      calls.saved += 1;
      return saveResult;
    },
  };
  const ws = new LuoguWorkspace(editor);
  editor.workspace = ws;
  ws.renderTabs = () => { calls.rendered += 1; };
  return { editor, ws, calls };
}

test('网页版取消另存为时，closeTab 不会删除未保存的标签页', async () => {
  const { ws, calls } = harness({ saveResult: false });
  const doc = { path: null, name: '未命名.md', content: '旧内容', dirty: true };
  ws.docs = [doc];
  ws.active = 0;
  ws._askUnsaved = async () => 'save';

  await ws.closeTab(0);

  assert.strictEqual(calls.saved, 1, '用户选择保存后应发起保存');
  assert.strictEqual(ws.docs.length, 1, '取消保存后标签页必须保留');
  assert.strictEqual(ws.docs[0], doc);
  assert.strictEqual(doc.dirty, true, '取消保存后文档仍应是脏的');
  assert.strictEqual(calls.rendered, 0, '保存失败时不应清掉脏标记并重绘');
});

test('网页版保存成功后，才清除脏标记并刷新标签', async () => {
  const { editor, ws, calls } = harness({ saveResult: true });
  const doc = { path: null, name: '未命名.md', content: '旧内容', dirty: true };
  ws.docs = [doc];
  ws.active = 0;

  const ok = await ws._saveThroughEditor(0, doc);

  assert.strictEqual(ok, true);
  assert.strictEqual(doc.content, '编辑器里的新内容');
  assert.strictEqual(doc.dirty, false);
  assert.strictEqual(calls.rendered, 1);
  assert.strictEqual(editor.workspace, ws, '临时摘除的 workspace 必须恢复');
});
