const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const root = path.resolve(__dirname, '..');

function fixture() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'luogu-version-'));
  fs.mkdirSync(path.join(dir, 'scripts'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'desktop/src-tauri'), { recursive: true });
  for (const file of ['bump-version.js', 'check-versions.js']) {
    fs.copyFileSync(path.join(root, 'scripts', file), path.join(dir, 'scripts', file));
  }
  for (const file of ['package.json', 'package-lock.json']) {
    fs.copyFileSync(path.join(root, file), path.join(dir, file));
  }
  for (const file of ['tauri.conf.json', 'Cargo.toml']) {
    fs.copyFileSync(path.join(root, 'desktop/src-tauri', file), path.join(dir, 'desktop/src-tauri', file));
  }
  return dir;
}

function run(dir, script, ...args) {
  return execFileSync(process.execPath, [path.join('scripts', script), ...args], {
    cwd: dir,
    encoding: 'utf8',
    stdio: 'pipe',
  });
}

test('bump-version updates both package-lock root version fields', () => {
  const dir = fixture();
  try {
    run(dir, 'bump-version.js', '9.8.7');
    const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8'));
    assert.strictEqual(lock.version, '9.8.7');
    assert.strictEqual(lock.packages[''].version, '9.8.7');
    run(dir, 'check-versions.js');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('check-versions rejects drift in the nested lockfile version', () => {
  const dir = fixture();
  try {
    const file = path.join(dir, 'package-lock.json');
    const lock = JSON.parse(fs.readFileSync(file, 'utf8'));
    lock.packages[''].version = '0.0.1';
    fs.writeFileSync(file, JSON.stringify(lock, null, 2) + '\n');
    assert.throws(() => run(dir, 'check-versions.js'), /版本号不一致/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
