const test = require('node:test');
const assert = require('node:assert');
const { LuoguWorkspace } = require('../src/luogu-workspace.js');

function memoryStorage() {
  const values = new Map();
  return {
    values,
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, String(value)); },
  };
}

function harness() {
  const state = { live: '' };
  const editor = {
    getContent: () => state.live,
    _saveDraftNow: () => true,
  };
  const ws = new LuoguWorkspace(editor, null);
  ws.enabled = true;
  ws.webAutosave = true;
  ws._toast = () => {};
  ws._setWebSaveStatus = () => {};
  return { ws, state };
}

function withStorage(storage, fn) {
  const previous = global.localStorage;
  global.localStorage = storage;
  try { return fn(); } finally {
    if (previous === undefined) delete global.localStorage;
    else global.localStorage = previous;
  }
}

test('web snapshots restore every tab and preserve an empty snapshot', () => {
  const storage = memoryStorage();
  withStorage(storage, () => {
    const { ws, state } = harness();
    state.live = 'latest A';
    ws.docs = [
      { path: null, name: 'a.md', content: 'old A', dirty: true },
      { path: null, name: 'b.md', content: 'B', dirty: false },
    ];
    ws.active = 0;
    assert.strictEqual(ws._persistWebDocs(), true);
    const restored = ws._restoreWebDocs();
    assert.deepStrictEqual(restored.map((d) => [d.name, d.content]), [
      ['a.md', 'latest A'], ['b.md', 'B'],
    ]);

    ws.docs = [];
    ws.active = 0;
    assert.strictEqual(ws._persistWebDocs(), true);
    assert.deepStrictEqual(ws._restoreWebDocs(), [], 'an empty commit must not resurrect the legacy array');
  });
});

test('a failed manifest commit keeps the prior committed snapshot and reports failure', () => {
  const storage = memoryStorage();
  withStorage(storage, () => {
    const { ws, state } = harness();
    state.live = 'old';
    ws.docs = [{ path: null, name: 'a.md', content: 'old', dirty: true }];
    ws.active = 0;
    assert.strictEqual(ws._persistWebDocs(), true);

    const setItem = storage.setItem.bind(storage);
    let failManifest = true;
    storage.setItem = (key, value) => {
      if (key === 'luogu_workspace_web_manifest' && failManifest) {
        failManifest = false;
        throw new Error('manifest quota');
      }
      setItem(key, value);
    };
    state.live = 'new';
    ws.docs[0].content = 'new';
    assert.strictEqual(ws._persistWebDocs(), false, 'a stale manifest must not be called saved');
    assert.strictEqual(ws._webPersistPending, true);
    const restored = ws._restoreWebDocs();
    assert.strictEqual(restored.length, 1);
    assert.strictEqual(restored[0].content, 'old', 'old and new generations must not be mixed');
  });
});

test('a complete legacy snapshot is a fallback when no manifest was committed', () => {
  const storage = memoryStorage();
  withStorage(storage, () => {
    const { ws, state } = harness();
    state.live = 'new';
    ws.docs = [{ path: null, name: 'a.md', content: 'new', dirty: true }];
    ws.active = 0;
    const setItem = storage.setItem.bind(storage);
    storage.setItem = (key, value) => {
      if (key === 'luogu_workspace_web_manifest') throw new Error('manifest quota');
      setItem(key, value);
    };
    assert.strictEqual(ws._persistWebDocs(), true);
    assert.strictEqual(ws._restoreWebDocs()[0].content, 'new');
  });
});

test('version 1 per-tab snapshots remain readable', () => {
  const storage = memoryStorage();
  storage.setItem('luogu_workspace_web_manifest', JSON.stringify({
    version: 1,
    docs: [{ id: 'tab-old', name: 'old.md' }],
  }));
  storage.setItem('luogu_workspace_web_doc_tab-old', JSON.stringify({
    name: 'old.md', content: 'legacy tab',
  }));
  withStorage(storage, () => {
    const { ws } = harness();
    const restored = ws._restoreWebDocs();
    assert.strictEqual(restored.length, 1);
    assert.strictEqual(restored[0].content, 'legacy tab');
  });
});

test('a storage adapter that discards writes is not reported as saved', () => {
  withStorage({
    getItem: () => null,
    setItem: () => {},
  }, () => {
    const { ws } = harness();
    assert.strictEqual(ws._storageSet('key', 'value'), false);
  });
});
