/**
 * Stage the built single-file editor as the desktop app's frontend.
 *
 * The desktop build deliberately has no frontend of its own: it uses the same
 * artifact users already download, so the two cannot drift apart. This copies
 * LuoguMarkdownEditor.html to desktop/dist/index.html, building it first if needed.
 * Tauri injects its own CSP and compile-time script hashes into this staged copy;
 * the web artifact's meta policy is removed so the two policies cannot intersect.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const artifact = path.join(root, 'LuoguMarkdownEditor.html');
const outDir = path.join(root, 'desktop', 'dist');

if (!fs.existsSync(artifact)) {
  console.log('[desktop] LuoguMarkdownEditor.html not found — building it first.');
  execFileSync(process.execPath, [path.join(root, 'build-standalone.js')], { stdio: 'inherit' });
}

fs.mkdirSync(outDir, { recursive: true });
let staged = fs.readFileSync(artifact, 'utf8');
let removedCsp = 0;
staged = staged.replace(
  /[ \t]*<meta\s+http-equiv=["']Content-Security-Policy["']\s+content="[^"]*"[^>]*>\r?\n?/i,
  () => { removedCsp += 1; return ''; },
);
// editor.js contains a template string for exported documents. Do not mistake
// that source text for a second, real meta element in the staged document.
const markup = staged.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
if (removedCsp !== 1 || /<meta\s+http-equiv=["']Content-Security-Policy["']/i.test(markup)) {
  throw new Error('desktop staging could not remove exactly one web CSP meta tag');
}
fs.writeFileSync(path.join(outDir, 'index.html'), staged);
const kb = Math.round(fs.statSync(artifact).size / 1024);
console.log(`[desktop] staged frontend: desktop/dist/index.html (${kb} KB)`);
