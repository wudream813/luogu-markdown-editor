/**
 * Save/autosave races: a write must only mark the document clean if the
 * snapshot it wrote is still the live content, and overlapping writes for one
 * document must not land out of order.
 */
const test = require('node:test');
const assert = require('node:assert');
const { LuoguWorkspace } = require('../src/luogu-workspace.js');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function waitFor(predicate, message) {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return;
    await tick();
  }
  assert.fail(message || 'timed out waiting for write');
}

/** A fake fs whose writes stay pending until the test releases each gate. */
function controlledFs() {
  const started = [];
  const gates = [];
  return {
    started,
    gates,
    writeTextFile(path, content) {
      started.push({ path, content });
      const gate = deferred();
      gates.push(gate);
      return gate.promise;
    },
    saveAs: async () => '/proj/out.md',
  };
}

function makeHarness({ fs, live = 'first', linter = null }) {
  const state = { live };
  const editor = {
    workspace: null,
    docName: 'untitled.md',
    getContent: () => state.live,
    setContent: (value) => { state.live = value; },
    saveMarkdownFile: async () => true,
    linter,
  };
  const ws = new LuoguWorkspace(editor, fs);
  editor.workspace = ws;
  ws.enabled = true;
  ws.render = async () => {};
  ws.renderTabs = () => {};
  ws._markDirtyInTree = () => {};
  ws._toast = () => {};
  ws._setSaveStatus = () => {};
  ws._pushRecent = () => {};
  ws._scheduleAutoSave = () => {};
  ws._scheduleWebPersist = () => {};
  return { ws, editor, state };
}

function doc(path, content) {
  return { path, name: path.split('/').pop(), content, dirty: true };
}

test('autosave keeps dirty when the user types while its write is in flight', async () => {
  const fs = controlledFs();
  const { ws, state } = makeHarness({ fs });
  const d = doc('/proj/a.md', 'first');
  ws.docs = [d];
  ws.active = 0;
  ws.autosaveToFile = true;

  const autosave = ws.autosaveNow();
  await waitFor(() => fs.started.length === 1);
  state.live = 'second';
  d.content = 'second';
  fs.gates[0].resolve();

  assert.strictEqual(await autosave, 1);
  assert.strictEqual(fs.started[0].content, 'first');
  assert.strictEqual(d.dirty, true, 'the newer buffer must still be marked unsaved');
});

test('saveIndex keeps dirty when more edits arrive during its write', async () => {
  const fs = controlledFs();
  const { ws, state } = makeHarness({ fs });
  ws.formatOnSave = false;
  const d = doc('/proj/a.md', 'first');
  ws.docs = [d];
  ws.active = 0;

  const saving = ws.saveIndex(0);
  await waitFor(() => fs.started.length === 1);
  state.live = 'second';
  d.content = 'second';
  fs.gates[0].resolve();

  assert.strictEqual(await saving, true);
  assert.strictEqual(fs.started[0].content, 'first');
  assert.strictEqual(d.content, 'second');
  assert.strictEqual(d.dirty, true, 'new edits must not be cleared by the older write');
});

test('autosave and manual save for one document are serialized in order', async () => {
  const fs = controlledFs();
  const { ws, state } = makeHarness({ fs });
  ws.autosaveToFile = true;
  ws.formatOnSave = false;
  const d = doc('/proj/a.md', 'first');
  ws.docs = [d];
  ws.active = 0;

  const autosave = ws.autosaveNow();
  await waitFor(() => fs.started.length === 1);

  state.live = 'second';
  d.content = 'second';
  const manual = ws.saveIndex(0);
  await tick();
  assert.strictEqual(fs.started.length, 1, 'manual save must wait for the in-flight autosave');

  fs.gates[0].resolve();
  await autosave;
  await waitFor(() => fs.started.length === 2);
  assert.strictEqual(fs.started[1].content, 'second');
  fs.gates[1].resolve();
  await manual;

  assert.strictEqual(d.content, 'second');
  assert.strictEqual(d.dirty, false);
});

test('web save keeps dirty when content changes while the save is awaited', async () => {
  const gate = deferred();
  let saveStarted;
  const started = new Promise((resolve) => { saveStarted = resolve; });
  const { ws, editor, state } = makeHarness({ fs: null });
  editor.saveMarkdownFile = async () => {
    saveStarted();
    await gate.promise;
    return true;
  };
  const d = { path: null, name: 'untitled.md', content: 'first', dirty: true };
  ws.docs = [d];
  ws.active = 0;

  const saving = ws._saveThroughEditor(0, d);
  await started;
  state.live = 'second';
  d.content = 'second';
  gate.resolve();

  assert.strictEqual(await saving, true);
  assert.strictEqual(d.content, 'second');
  assert.strictEqual(d.dirty, true);
});

test('closeTab does not close when new edits arrive during the save it chose', async () => {
  const fs = controlledFs();
  const { ws, state } = makeHarness({ fs });
  ws.formatOnSave = false;
  const d = doc('/proj/a.md', 'first');
  ws.docs = [d];
  ws.active = 0;
  ws._askUnsaved = async () => 'save';

  const closing = ws.closeTab(0);
  await waitFor(() => fs.started.length === 1);
  state.live = 'second';
  d.content = 'second';
  fs.gates[0].resolve();
  await closing;

  assert.strictEqual(ws.docs.length, 1, 'the tab must remain open');
  assert.strictEqual(ws.docs[0], d);
  assert.strictEqual(d.dirty, true);
});
