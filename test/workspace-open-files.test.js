/**
 * Files opened through the OS file association are queued in Rust. The
 * front-end must drain that queue (also when the wake-up event arrives while a
 * previous drain is still opening files).
 */
const test = require('node:test');
const assert = require('node:assert');
const { LuoguWorkspace } = require('../src/luogu-workspace.js');

function deferred() {
  let resolve;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

async function waitFor(predicate, message) {
  for (let i = 0; i < 100; i += 1) {
    if (predicate()) return;
    await tick();
  }
  assert.fail(message || 'timed out');
}

function makeWorkspace() {
  const editor = {
    workspace: null,
    docName: 'untitled.md',
    getContent: () => '',
    setContent: () => {},
  };
  const fs = { writeTextFile: async () => {} };
  const ws = new LuoguWorkspace(editor, fs);
  editor.workspace = ws;
  ws.enabled = true;
  ws.render = async () => {};
  ws.renderTabs = () => {};
  ws._toast = () => {};
  return ws;
}

test('startup files and later OS-open notifications are drained in order', async () => {
  const ws = makeWorkspace();
  const opened = [];
  let listener = null;
  let calls = 0;
  const batches = [['/proj/a.md', '/proj/b.md'], ['/proj/c.md'], []];
  const gate = deferred();
  let firstBatchOpened = false;

  ws._openDroppedPaths = async (paths) => {
    opened.push(...paths);
    if (!firstBatchOpened) {
      firstBatchOpened = true;
      await gate.promise;
    }
  };

  const originalTauri = global.__TAURI__;
  global.__TAURI__ = {
    core: {
      invoke: async (command) => {
        assert.strictEqual(command, 'take_opened_files');
        calls += 1;
        return batches.shift() || [];
      },
    },
    event: {
      listen: async (name, handler) => {
        assert.strictEqual(name, 'luogu-open-files');
        listener = handler;
        return () => {};
      },
    },
  };
  try {
    ws._bindOpenedFiles();
    await waitFor(() => opened.length === 2);
    assert.deepStrictEqual(opened, ['/proj/a.md', '/proj/b.md']);

    // The OS opened another file while the first batch was still being opened.
    // The wake-up must not be lost even though a drain is already in flight.
    listener();
    gate.resolve();
    await waitFor(() => opened.length === 3);
    assert.deepStrictEqual(opened, ['/proj/a.md', '/proj/b.md', '/proj/c.md']);
    assert.strictEqual(calls, 2);
  } finally {
    if (originalTauri === undefined) delete global.__TAURI__;
    else global.__TAURI__ = originalTauri;
  }
});

test('the startup drain waits until the open-files listener is active', async () => {
  const ws = makeWorkspace();
  const opened = [];
  let calls = 0;
  let releaseListen;
  const listeningGate = new Promise((resolve) => { releaseListen = resolve; });
  ws._openDroppedPaths = async (paths) => { opened.push(...paths); };

  const originalTauri = global.__TAURI__;
  global.__TAURI__ = {
    core: {
      invoke: async () => {
        calls += 1;
        return ['/proj/startup.md'];
      },
    },
    event: {
      listen: async () => {
        await listeningGate;
        return () => {};
      },
    },
  };
  try {
    ws._bindOpenedFiles();
    await tick();
    await tick();
    assert.strictEqual(calls, 0, 'a path opened before listener activation must stay queued');
    releaseListen();
    await waitFor(() => opened.length === 1);
    assert.deepStrictEqual(opened, ['/proj/startup.md']);
  } finally {
    if (originalTauri === undefined) delete global.__TAURI__;
    else global.__TAURI__ = originalTauri;
  }
});
