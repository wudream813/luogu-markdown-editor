/**
 * Regression coverage for the attachment review's useful UI improvements:
 * fine source anchors, sidebar outline navigation, content-only zoom, and the
 * native-sidebar layout at a narrow window width. The filesystem is stubbed;
 * no native window or real document is touched.
 */
const path = require('path');
const { chromium } = require('playwright');

(async () => {
  const app = process.argv[2]
    || 'file://' + path.resolve(__dirname, '..', 'LuoguMarkdownEditor.html');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  let pass = 0;
  let fail = 0;
  const ck = (condition, name, detail) => {
    if (condition) { pass++; console.log('  ✅', name); }
    else { fail++; console.log('  ❌', name, detail || ''); }
  };
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    window.__TAURI__ = {
      fs: {
        readTextFile: async () => '',
        writeTextFile: async () => {},
        readDir: async () => [],
      },
      dialog: {
        open: async () => null,
        save: async () => null,
        confirm: async () => true,
      },
    };
  });
  await page.goto(app, { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  const markdown = [
    '# First', '', 'intro one', 'intro two', '',
    '## Second', '', '```js', 'a', 'b', '```', '',
    '| H |', '| - |', '| x |', '', '### Third', '', 'end',
  ].join('\n');
  await page.evaluate((doc) => LuoguEditor.setContent(doc, false), markdown);
  await page.waitForTimeout(400);

  const anchors = await page.evaluate(() => [...document.querySelectorAll(
    '#previewContent [data-scroll-src-line]',
  )].map((el) => Number(el.getAttribute('data-scroll-src-line'))));
  ck(anchors.includes(2) && anchors.includes(3) && anchors.includes(8) && anchors.includes(9),
    'multiline prose and code rows have fine source anchors', JSON.stringify(anchors));
  ck(anchors.includes(12) && anchors.includes(14), 'table header and body rows have source anchors');

  await page.click('#wsOutlineTab');
  await page.waitForTimeout(150);
  const outline = await page.evaluate(() => [...document.querySelectorAll('.ws-outline-item')]
    .map((el) => ({ title: el.textContent, line: Number(el.dataset.srcLine) })));
  ck(outline.length === 3 && outline[1].title === 'Second' && outline[1].line === 5,
    'outline lists headings with their source rows', JSON.stringify(outline));
  await page.evaluate(() => document.querySelectorAll('.ws-outline-item')[1].click());
  await page.waitForTimeout(250);
  ck(await page.evaluate(() => LuoguEditor.caretSourcePosition(
    LuoguEditor.textarea.value, LuoguEditor.textarea.selectionStart,
  )) === 5, 'outline click moves the caret to the selected heading');
  ck(await page.evaluate(() => document.querySelector('.ws-outline-item.is-active')?.textContent)
    === 'Second', 'outline marks the active heading');

  const fontBefore = await page.evaluate(() => ({
    preview: parseFloat(getComputedStyle(document.getElementById('previewContent')).fontSize),
    editor: parseFloat(getComputedStyle(document.getElementById('editorTextarea')).fontSize),
    toolbar: parseFloat(getComputedStyle(document.querySelector('.toolbar-container')).fontSize),
  }));
  await page.evaluate(() => LuoguEditor.setContentZoom(120));
  await page.waitForTimeout(250);
  const fontAfter = await page.evaluate(() => ({
    preview: parseFloat(getComputedStyle(document.getElementById('previewContent')).fontSize),
    editor: parseFloat(getComputedStyle(document.getElementById('editorTextarea')).fontSize),
    toolbar: parseFloat(getComputedStyle(document.querySelector('.toolbar-container')).fontSize),
    scale: document.getElementById('mainWorkspace').style.getPropertyValue('--luogu-content-scale'),
  }));
  ck(Math.abs(fontAfter.preview - fontBefore.preview * 1.2) < 0.1
    && Math.abs(fontAfter.editor - fontBefore.editor * 1.2) < 0.1,
  'content zoom scales editor and preview typography', JSON.stringify({ fontBefore, fontAfter }));
  ck(fontAfter.toolbar === fontBefore.toolbar && fontAfter.scale === '1.2',
    'content zoom leaves toolbar chrome unchanged');

  const previewBox = await page.locator('#previewContent').boundingBox();
  await page.mouse.move(previewBox.x + previewBox.width / 2, previewBox.y + 100);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -120);
  await page.keyboard.up('Control');
  await page.waitForTimeout(300);
  ck(await page.evaluate(() => LuoguEditor._contentZoom) === 130,
    'Ctrl+wheel over preview zooms content in 10% steps');
  await page.evaluate(() => LuoguEditor.setContentZoom(1000));
  ck(await page.evaluate(() => LuoguEditor._contentZoom) === 200, 'content zoom clamps at 200%');
  await page.evaluate(() => LuoguEditor.setContentZoom(-1000));
  ck(await page.evaluate(() => LuoguEditor._contentZoom) === 70, 'content zoom clamps at 70%');

  const longDocument = Array.from({ length: 70 }, (_, i) => [
    `# Section ${i}`, '',
    ...Array.from({ length: 5 }, (_, j) => `Paragraph ${i}-${j} with enough words to wrap in the editor pane.`),
  ].join('\n')).join('\n\n');
  await page.evaluate((doc) => {
    LuoguEditor.scrollSyncEnabled = false;
    LuoguEditor.setContent(doc, false);
  }, longDocument);
  await page.waitForTimeout(350);
  const zoomBefore = await page.evaluate(() => {
    const editor = LuoguEditor.textarea;
    const preview = LuoguEditor.previewEl;
    editor.scrollTop = 1200;
    preview.scrollTop = 1200;
    const ratio = (el) => el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
    const before = { editor: ratio(editor), preview: ratio(preview) };
    LuoguEditor.setContentZoom(140);
    return before;
  });
  await page.waitForTimeout(250);
  const zoomAfter = await page.evaluate(() => {
    const ratio = (el) => el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight);
    return { editor: ratio(LuoguEditor.textarea), preview: ratio(LuoguEditor.previewEl) };
  });
  ck(Math.abs(zoomAfter.editor - zoomBefore.editor) < 0.03
    && Math.abs(zoomAfter.preview - zoomBefore.preview) < 0.03,
  'zoom preserves each pane scroll position', JSON.stringify({ zoomBefore, zoomAfter }));

  await page.evaluate(() => LuoguEditor.setViewMode('preview-only', true));
  await page.evaluate(() => {
    const items = document.querySelectorAll('.ws-outline-item');
    items[items.length - 1].click();
  });
  await page.waitForTimeout(250);
  ck(await page.evaluate(() => LuoguEditor.previewEl.scrollTop > 0),
    'outline navigation works in preview-only mode');

  await page.evaluate(() => LuoguEditor.setViewMode('typora', true));
  await page.waitForTimeout(150);
  await page.evaluate(() => document.querySelector('#previewContent > p').click());
  await page.waitForTimeout(150);
  ck(await page.evaluate(() => !!document.querySelector('.typora-block-input')),
    'Typora block opens for the commit-before-navigation check');
  await page.evaluate(() => {
    document.querySelector('.typora-block-input').value = '已提交的段落。';
    LuoguEditor.jumpToSourceLine(0, 'heading-section-0');
  });
  await page.waitForTimeout(250);
  ck(await page.evaluate(() => LuoguEditor.textarea.value.includes('已提交的段落。')
    && !document.querySelector('.typora-block-input')),
  'outline navigation commits an open Typora edit');
  await page.evaluate(() => LuoguEditor.setViewMode('split', true));

  await page.setViewportSize({ width: 700, height: 800 });
  await page.waitForTimeout(250);
  const narrow = await page.evaluate(() => ({
    direction: getComputedStyle(document.getElementById('mainWorkspace')).flexDirection,
    sidebar: document.getElementById('workspacePanel').getBoundingClientRect().width,
    editor: document.getElementById('editorPane').getBoundingClientRect().width,
    preview: document.getElementById('previewPane').getBoundingClientRect().width,
  }));
  ck(narrow.direction === 'row' && narrow.sidebar > 0 && narrow.editor > 0 && narrow.preview > 0,
    'native sidebar stays in a row in a narrow desktop window', JSON.stringify(narrow));
  ck(errors.length === 0, 'no browser runtime errors', errors.join(' | '));

  console.log(`\nAttachment improvements ${pass} 项，失败 ${fail}`);
  await browser.close();
  if (fail) process.exitCode = 1;
})().catch((error) => { console.error(error); process.exit(1); });
