/**
 * Unsaved-work guards around closing the window/tab. The native close event
 * must stop first, ask about every dirty tab, and only destroy the window
 * after the user has saved or discarded them.
 */
const test = require('node:test');
const assert = require('node:assert');
const { LuoguWorkspace } = require('../src/luogu-workspace.js');

function tick() {
  return new Promise((resolve) => setImmediate(resolve));
}

function makeHarness({ web = false, live = '' } = {}) {
  const state = { live };
  const fs = web ? null : { writeTextFile: async () => {} };
  const editor = {
    workspace: null,
    docName: 'untitled.md',
    getContent: () => state.live,
    setContent: (value) => { state.live = value; },
    saveMarkdownFile: async () => true,
    _saveDraftNow: () => {},
  };
  const ws = new LuoguWorkspace(editor, fs);
  editor.workspace = ws;
  ws.enabled = true;
  ws.renderTabs = () => {};
  ws._toast = () => {};
  return { ws, editor, state };
}

function dirtyDoc(name, content = 'changed') {
  return { path: `/proj/${name}`, name, content, dirty: true };
}

test('hasUnsavedChanges also notices live editor content not yet reflected in the tab', () => {
  const { ws, state } = makeHarness();
  const d = { path: '/proj/a.md', name: 'a.md', content: 'saved', dirty: false };
  ws.docs = [d];
  ws.active = 0;
  state.live = 'saved';
  assert.strictEqual(ws.hasUnsavedChanges(), false);

  state.live = 'typed but not marked';
  assert.strictEqual(ws.hasUnsavedChanges(), true);

  state.live = 'saved';
  d.dirty = true;
  assert.strictEqual(ws.hasUnsavedChanges(), true);
});

test('closeTab also catches live buffer changes that never set the dirty flag', async () => {
  const { ws, state } = makeHarness();
  const d = { path: null, name: 'a.md', content: 'saved', dirty: false };
  ws.docs = [d];
  ws.active = 0;
  state.live = 'edited without an input event';

  let asked = 0;
  ws._askUnsaved = async () => { asked += 1; return 'cancel'; };
  await ws.closeTab(0);

  assert.strictEqual(asked, 1);
  assert.strictEqual(ws.docs.length, 1);
});

test('_confirmCloseAll prompts each dirty tab and saves only those tabs', async () => {
  const { ws, state } = makeHarness();
  const a = { path: '/proj/a.md', name: 'a.md', content: 'A', dirty: true };
  const b = { path: '/proj/b.md', name: 'b.md', content: 'B', dirty: false };
  const c = { path: '/proj/c.md', name: 'c.md', content: 'C', dirty: true };
  ws.docs = [a, b, c];
  ws.active = 0;
  state.live = 'A';

  const asked = [];
  const saved = [];
  ws._askUnsaved = async (name) => { asked.push(name); return 'save'; };
  ws.saveIndex = async (i) => { saved.push(i); ws.docs[i].dirty = false; return true; };

  assert.strictEqual(await ws._confirmCloseAll(), true);
  assert.deepStrictEqual(asked, ['a.md', 'c.md']);
  assert.deepStrictEqual(saved, [0, 2]);
});

test('_confirmCloseAll stops on Cancel and on a failed/unsafe save', async () => {
  const { ws, state } = makeHarness();
  const d = dirtyDoc('a.md');
  ws.docs = [d];
  ws.active = 0;
  state.live = d.content;

  let saves = 0;
  ws.saveIndex = async () => { saves += 1; return true; };
  ws._askUnsaved = async () => 'cancel';
  assert.strictEqual(await ws._confirmCloseAll(), false);
  assert.strictEqual(saves, 0);

  ws._askUnsaved = async () => 'save';
  ws.saveIndex = async () => { saves += 1; return false; };
  assert.strictEqual(await ws._confirmCloseAll(), false);

  // The write succeeded, but the user changed the buffer while it was running.
  ws.saveIndex = async () => { saves += 1; return true; };
  assert.strictEqual(await ws._confirmCloseAll(), false);
  assert.strictEqual(saves, 2);
});

test('native close request prevents the close, confirms, then destroys the window', async () => {
  const { ws, state } = makeHarness();
  const d = dirtyDoc('a.md');
  ws.docs = [d];
  ws.active = 0;
  state.live = d.content;

  const order = [];
  ws._confirmCloseAll = async () => { order.push('confirm'); return true; };
  const event = { preventDefault() { order.push('prevent'); } };
  const win = { destroy: async () => { order.push('destroy'); } };

  await ws._handleWindowCloseRequested(event, win);
  assert.deepStrictEqual(order, ['prevent', 'confirm', 'destroy']);
  assert.strictEqual(ws._allowWindowClose, true);
});

test('native close request leaves the window open on Cancel or when nothing is dirty', async () => {
  const { ws, state } = makeHarness();
  const d = dirtyDoc('a.md');
  ws.docs = [d];
  ws.active = 0;
  state.live = d.content;

  let destroyed = 0;
  let prevented = 0;
  let confirmed = 0;
  ws._confirmCloseAll = async () => { confirmed += 1; return false; };
  await ws._handleWindowCloseRequested(
    { preventDefault() { prevented += 1; } },
    { destroy: async () => { destroyed += 1; } },
  );
  assert.strictEqual(prevented, 1);
  assert.strictEqual(destroyed, 0);
  assert.strictEqual(ws._allowWindowClose, false);

  d.dirty = false;
  state.live = d.content;
  await ws._handleWindowCloseRequested(
    { preventDefault() { prevented += 1; } },
    { destroy: async () => { destroyed += 1; } },
  );
  assert.strictEqual(prevented, 1, 'a clean window must be left to the normal close path');
  assert.strictEqual(destroyed, 0);
  assert.strictEqual(confirmed, 1);
});

test('beforeunload warns for a dirty desktop document and stays silent when clean', () => {
  const { ws, state } = makeHarness();
  const d = { path: '/proj/a.md', name: 'a.md', content: 'saved', dirty: false };
  ws.docs = [d];
  ws.active = 0;
  state.live = 'saved';

  const cleanEvent = {
    defaultPrevented: false,
    returnValue: undefined,
    preventDefault() { this.defaultPrevented = true; },
  };
  ws._handleBeforeUnload(cleanEvent);
  assert.strictEqual(cleanEvent.defaultPrevented, false);

  state.live = 'edited';
  const dirtyEvent = {
    defaultPrevented: false,
    returnValue: undefined,
    preventDefault() { this.defaultPrevented = true; },
  };
  ws._handleBeforeUnload(dirtyEvent);
  assert.strictEqual(dirtyEvent.defaultPrevented, true);
  assert.strictEqual(dirtyEvent.returnValue, '');
});

test('web beforeunload flushes the tab snapshot first and skips the warning when it succeeds', () => {
  const { ws, state } = makeHarness({ web: true });
  const d = { path: null, name: 'a.md', content: 'first', dirty: true };
  ws.docs = [d];
  ws.active = 0;
  state.live = 'latest content';
  ws.webAutosave = true;
  ws._webPersistPending = true;

  const saved = {};
  global.localStorage = {
    getItem: (key) => Object.prototype.hasOwnProperty.call(saved, key) ? saved[key] : null,
    setItem: (key, value) => { saved[key] = value; },
  };
  try {
    const event = {
      defaultPrevented: false,
      returnValue: undefined,
      preventDefault() { this.defaultPrevented = true; },
    };
    ws._handleBeforeUnload(event);
    assert.strictEqual(event.defaultPrevented, false, 'a successful flush loses nothing');
    assert.ok(saved.luogu_workspace_web_docs.includes('latest content'));
    assert.strictEqual(ws._webPersistPending, false);
  } finally {
    delete global.localStorage;
  }
});

test('web beforeunload still warns when the tab snapshot cannot be written', () => {
  const { ws, state } = makeHarness({ web: true });
  const d = { path: null, name: 'a.md', content: 'first', dirty: true };
  ws.docs = [d];
  ws.active = 0;
  state.live = 'latest content';
  ws.webAutosave = true;
  ws._webPersistPending = true;

  global.localStorage = {
    getItem: () => null,
    setItem: () => { throw new Error('quota'); },
  };
  try {
    const event = {
      defaultPrevented: false,
      returnValue: undefined,
      preventDefault() { this.defaultPrevented = true; },
    };
    ws._handleBeforeUnload(event);
    assert.strictEqual(event.defaultPrevented, true);
    assert.strictEqual(ws._webPersistPending, true);
  } finally {
    delete global.localStorage;
  }
});

test('the unload guard registers a beforeunload listener', () => {
  const { ws } = makeHarness();
  let handler = null;
  const original = global.addEventListener;
  global.addEventListener = (type, fn) => {
    if (type === 'beforeunload') handler = fn;
  };
  try {
    ws._bindUnloadGuard();
  } finally {
    if (original === undefined) delete global.addEventListener;
    else global.addEventListener = original;
  }
  assert.strictEqual(typeof handler, 'function');
});

test('the close guard binds Tauri onCloseRequested to the window-close handler', async () => {
  const { ws, state } = makeHarness();
  const d = dirtyDoc('a.md');
  ws.docs = [d];
  ws.active = 0;
  state.live = d.content;

  let registered = null;
  let destroyed = 0;
  const originalTauri = global.__TAURI__;
  global.__TAURI__ = {
    window: {
      getCurrentWindow: () => ({
        onCloseRequested: async (handler) => {
          registered = handler;
          return () => {};
        },
        destroy: async () => { destroyed += 1; },
      }),
    },
  };
  try {
    ws._bindCloseGuard();
    await tick();
    assert.strictEqual(typeof registered, 'function');
    ws._askUnsaved = async () => 'discard';
    await registered({ preventDefault() {} });
    assert.strictEqual(destroyed, 1);
  } finally {
    if (originalTauri === undefined) delete global.__TAURI__;
    else global.__TAURI__ = originalTauri;
  }
});
