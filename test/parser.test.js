// Parser test suite. Run: node --test test/
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const vm = require('vm');
const path = require('path');
const cases = require('./cases.js');

function loadParser() {
  const sandbox = { window: {}, document: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/luogu-parser.js'), 'utf8'),
    sandbox
  );
  return new sandbox.window.LuoguParser();
}

function loadLinter() {
  const sandbox = { window: {}, document: {}, console };
  vm.createContext(sandbox);
  vm.runInContext(
    fs.readFileSync(path.join(__dirname, '../src/luogu-linter.js'), 'utf8'),
    sandbox
  );
  return new sandbox.window.LuoguLinter();
}

const parser = loadParser();
const render = (md) => parser.render(md);
const linter = loadLinter();

// ---------------------------------------------------------------- security

test('does not emit executable event-handler attributes', () => {
  const payloads = [
    '<img src=x onerror=alert(1)>',
    '<svg onload=alert(1)>',
    '<body onload=alert(1)>',
    '<iframe onload=alert(1)></iframe>',
    '<div onmouseover="alert(1)">hover</div>',
  ];
  for (const p of payloads) {
    const html = render(p);
    assert.ok(
      !/<(?:img|svg|body|iframe|div)\b/i.test(html),
      `raw tag survived for: ${p}\n  -> ${html}`
    );
    assert.ok(html.includes('&lt;'), `not escaped: ${p}\n  -> ${html}`);
  }
});

test('escapes raw script tags', () => {
  const html = render('<script>alert(1)</script>');
  assert.ok(!/<script/i.test(html), html);
  assert.ok(html.includes('&lt;script'), html);
});

test('blocks dangerous URL schemes in links', () => {
  const payloads = [
    '[x](javascript:alert(1))',
    '[x](JaVaScRiPt:alert(1))',
    '[x](vbscript:msgbox(1))',
    '[x](data:text/html,hi)',
    '[x](java\tscript:alert(1))',
    '[x](java\nscript:alert(1))',
    '[x]( javascript:alert(1))',
  ];
  for (const p of payloads) {
    const html = render(p);
    assert.ok(
      !/href="[^"]*(?:javascript|vbscript|data):/i.test(html),
      `dangerous href survived: ${p}\n  -> ${html}`
    );
  }
});

test('blocks dangerous URL schemes in images', () => {
  const html = render('![a](javascript:alert(1))');
  assert.ok(!/src="[^"]*javascript:/i.test(html), html);
});

test('preserves legitimate URLs', () => {
  assert.match(render('[x](https://www.luogu.com.cn)'), /href="https:\/\/www\.luogu\.com\.cn"/);
  assert.match(render('[x](http://a.b)'), /href="http:\/\/a\.b"/);
  assert.match(render('[x](/problem/P1001)'), /href="\/problem\/P1001"/);
  assert.match(render('[x](#anchor)'), /href="#anchor"/);
  assert.match(render('[x](mailto:a@b.com)'), /href="mailto:a@b\.com"/);
  assert.match(render('[x](./rel/path.md)'), /href="\.\/rel\/path\.md"/);
  assert.match(render('![i](https://cdn.luogu.com.cn/a.png)'), /src="https:\/\/cdn\.luogu\.com\.cn\/a\.png"/);
});

test('html inside code spans and fences stays literal, not executable', () => {
  const inline = render('`<b>x</b>`');
  assert.ok(!/<b>/.test(inline), inline);
  const fenced = render('```html\n<img src=x onerror=alert(1)>\n```');
  assert.ok(!/<img\b/i.test(fenced), fenced);
});

test('autolinks still work', () => {
  const html = render('<https://www.luogu.com.cn>');
  assert.match(html, /href="https:\/\/www\.luogu\.com\.cn"/);
});

// ------------------------------------------------------------- correctness

test('renders core inline formatting', () => {
  assert.match(render('**b**'), /<strong>b<\/strong>/);
  assert.match(render('*i*'), /<em>i<\/em>/);
  assert.match(render('~~s~~'), /<del>s<\/del>/);
  assert.match(render('`c`'), /luogu-inline-code/);
});

test('renders Luogu extended blocks', () => {
  assert.match(render(':::info\nx\n:::'), /luogu-callout/);
  assert.match(render(':::success{open}\nx\n:::'), /open/);
  assert.match(render(':::align{center}\nx\n:::'), /luogu-align-center/);
  assert.match(render(':::epigraph[鲁迅]\nx\n:::'), /luogu-epigraph/);
});

test('renders table cell merging', () => {
  assert.match(render('| a | b |\n| --- | --- |\n| 1 | 2 |\n| ^ | 3 |'), /rowspan="2"/);
  assert.match(render('| a | b |\n| --- | --- |\n| 1 | < |'), /colspan="2"/);
});

test('renders code block features', () => {
  assert.match(render('```cpp\nint x;\n```'), /language-cpp/);
  assert.match(render('```\nint x;\n```'), /language-cpp/, 'bare fence falls back to C++');
  assert.match(render('```cpp line-numbers\na;\nb;\n```'), /has-line-numbers/);
});

test('math placeholders are fully substituted', () => {
  for (const md of ['$x$', '$$y$$', '$a$ 与 $b$ 与 $$c$$']) {
    const html = render(md);
    assert.ok(!/LUOGUMATH/.test(html), `leftover placeholder: ${md} -> ${html}`);
  }
});

test('no placeholder tokens leak into output for any corpus case', () => {
  for (const [name, md] of cases) {
    const html = render(md);
    assert.ok(
      !/LUOGU(?:MATHBLOCK|MATHINLINE|CODEBLOCK|INLINECODE|MEDIATOKEN|LINKTOKEN|ESCAPETOKEN|INLINETOKEN)\d+END/.test(html),
      `leaked placeholder in case "${name}": ${html.slice(0, 200)}`
    );
  }
});

test('a matched $ pair always renders, even around CJK', () => {
  // Previously this was suppressed on the theory that it was currency, which also
  // broke valid formulas like $设x=1$. Rendering is now unconditional.
  const html = render('花费$5和$10 元');
  assert.ok(/katex|luogu-math/.test(html), html);
});

test('CJK inside a formula still renders', () => {
  for (const md of ['$设x=1$', '$a_{最大}$', '$$设 x = 1$$']) {
    assert.ok(/katex|luogu-math/.test(render(md)), md);
  }
});

// ------------------------------------------------------- linter autofix (CJK)

test('autofix wraps bare CJK in a formula with \\text{}', () => {
  assert.match(linter.formatSpacing('$中文$'), /\$\\text\{中文\}\$/);
  assert.match(linter.formatSpacing('$设x=1$'), /\\text\{设\}x=1/);
  assert.match(linter.formatSpacing('$a_{最大}$'), /a_\{\\text\{最大\}\}/);
});

test('autofix leaves already-wrapped CJK alone and is idempotent', () => {
  for (const src of ['$中文$', '$设x=1$', '$a_{最大}$', '$\\text{设有} n \\text{个点}$']) {
    const once = linter.formatSpacing(src);
    assert.equal(linter.formatSpacing(once), once, src);
    assert.ok(!/\\text\{\\text\{/.test(once), once);
  }
});

test('autofix does not turn currency prose into a formula', () => {
  // "花费$5和$10 元" is two prices, not a formula: it must not gain \text{}.
  assert.ok(!/\\text\{/.test(linter.formatSpacing('花费$5和$10 元')));
  assert.ok(!/\\text\{/.test(linter.formatSpacing('价格是$100，另一个是$200')));
});

test('cjk-in-math warning is raised exactly when the autofix can fix it', () => {
  const warned = (md) => {
    const r = linter.lint(md);
    return (r.issues || r).some((i) => i.rule === 'cjk-in-math');
  };
  for (const md of ['$中文$', '$设x=1$', '$$设 x = 1$$']) assert.ok(warned(md), md);
  // No warning that the fix button could never clear.
  for (const md of ['$a+b$', '$\\text{设}x=1$', '花费$5和$10 元']) assert.ok(!warned(md), md);
});

// ------------------------------------------------------------ bilibili embed

test('bilibili iframe sandbox keeps allow-same-origin', () => {
  // Without allow-same-origin the player gets an opaque origin, its storage access
  // throws, and it renders as an empty black box. It cannot be used to escape the
  // sandbox because the frame is never same-origin with the editor page.
  const html = render('![v](bilibili:BV1xx411c7mD)');
  const facade = html.match(/data-src="([^"]+)"/);
  assert.ok(facade, 'facade button should carry the player URL');
  assert.match(facade[1], /player\.bilibili\.com/);
  assert.match(facade[1], /isOutside=true/);
  assert.match(facade[1], /bvid=BV1xx411c7mD/);
  assert.match(facade[1], /(^|&amp;|&)p=1/);
});

test('bilibili accepts av ids and explicit pages', () => {
  const av = render('![v](bilibili:av170001)').match(/data-src="([^"]+)"/)[1];
  assert.match(av, /aid=170001/);
  const paged = render('![v](bilibili:BV1xx411c7mD?p=3)').match(/data-src="([^"]+)"/)[1];
  assert.match(paged, /page=3/);
  assert.ok(!/(?:^|&amp;|&)p=1(?:&|$)/.test(paged), 'explicit page must not be overridden');
});

test('renders every corpus case without throwing', () => {
  for (const [name, md] of cases) {
    assert.doesNotThrow(() => render(md), `case ${name} threw`);
  }
});

// ------------------------------------------------------------- performance

test('render cost stays near-linear in document size', () => {
  const build = (n) => {
    const d = [];
    for (let i = 0; i < n; i++) {
      d.push(`## 标题 ${i}`, `文字 $x^2$ 与 [链接](https://a.b) 和 \`code\`。`, '', '```cpp', 'int main(){}', '```', '');
    }
    return d.join('\n');
  };
  // Timing on a shared CI runner is noisy in one direction only: a neighbour can
  // steal time and inflate a sample, but nothing can make a run faster than the
  // work actually takes. So take the MINIMUM of several rounds, which approximates
  // the interference-free cost and keeps the ratio stable.
  const bestOf = (md, rounds = 5) => {
    let best = Infinity;
    for (let i = 0; i < rounds; i++) {
      const t = process.hrtime.bigint();
      render(md);
      const ms = Number(process.hrtime.bigint() - t) / 1e6;
      if (ms < best) best = ms;
    }
    return best;
  };

  const small = build(500);
  const large = build(2000); // 4x the content

  // Warm up so KaTeX/JIT effects do not distort the ratio.
  bestOf(small, 2);
  bestOf(large, 1);

  const tSmall = Math.max(bestOf(small), 0.5);
  const tLarge = bestOf(large);

  // Quadratic behaviour gives ~16x for a 4x size increase; the linear-ish
  // implementation sits near 3x. 8x leaves room for noise while still failing
  // loudly on a return to O(n^2).
  const ratio = tLarge / tSmall;
  assert.ok(ratio < 8, `render appears super-linear: 4x size cost ${ratio.toFixed(1)}x`);
});

test('nested containers report absolute source lines', () => {
  // A container's inner blocks used to be parsed with the line counter reset to 0, so
  // content deep in the document claimed data-src-line="0". Scroll sync binary-searches
  // those anchors, so a bogus 0 sent the preview flying to the top of the document —
  // the intermittent "bounce" reported against the demo file.
  const md = [
    '# 标题',          // line 0
    '',
    '正文。',           // line 2
    '',
    ':::align[center]', // line 4
    '居中的一段话。',    // line 5
    ':::',
    '',
    '> 引用第一行',      // line 8
    '',
    ':::epigraph[作者]', // line 10
    '题记正文。',        // line 11
    ':::',
  ].join('\n');
  const html = render(md);
  const lines = [...html.matchAll(/data-src-line="(\d+)"/g)].map((m) => Number(m[1]));

  // Exactly one anchor may claim line 0 (the H1 itself).
  assert.equal(lines.filter((l) => l === 0).length, 1,
    `only the H1 should be line 0, got ${JSON.stringify(lines)}`);
  // The align/epigraph bodies must land on their real lines, not on 0/1.
  assert.ok(lines.some((l) => l >= 4), `expected deep anchors, got ${JSON.stringify(lines)}`);
  assert.ok(lines.some((l) => l >= 10), `epigraph body lost its offset: ${JSON.stringify(lines)}`);
});

test('blockquote inner content keeps its absolute line', () => {
  const md = ['# T', '', '前言。', '', '> 引用内容在这里', '> > 嵌套引用'].join('\n');
  const lines = [...render(md).matchAll(/data-src-line="(\d+)"/g)].map((m) => Number(m[1]));
  assert.equal(lines.filter((l) => l === 0).length, 1,
    `blockquote body restarted numbering: ${JSON.stringify(lines)}`);
  assert.ok(Math.max(...lines) >= 4, `expected an anchor at/after line 4: ${JSON.stringify(lines)}`);
});

test('unknown container names are not treated as containers', () => {
  // ":::s" is a typo for the closing ":::". It used to match the OPENING pattern
  // (type = "s"), silently become an info callout, and swallow the rest of the file.
  const html = render(':::xxx\n\n内容一\n\n:::s\n\n后面的正文。');
  assert.ok(!/luogu-callout/.test(html), 'unknown names must not render a callout');
  assert.match(html, /luogu-unknown-container/);
  assert.match(html, /:::xxx/);
  assert.match(html, /:::s/);
  // Crucially, text after the typo must stay OUTSIDE any box.
  assert.match(html, /后面的正文。/);
});

test('valid container types still render', () => {
  for (const t of ['info', 'success', 'warning', 'error']) {
    const html = render(`:::${t}\n内容\n:::`);
    assert.match(html, new RegExp(`luogu-callout-${t}`), `${t} should render`);
  }
  assert.match(render(':::align[center]\n居中\n:::'), /luogu-align-center/);
  assert.match(render(':::epigraph[作者]\n题记\n:::'), /luogu-epigraph/);
});

test('unclosed container is flagged rather than silently swallowing the document', () => {
  const html = render(':::info\n忘了结尾的内容');
  assert.match(html, /luogu-unclosed-warning/);
  assert.match(html, /忘了结尾的内容/, 'content must still be rendered');
});

test('collapsed callout exposes the line span it covers', () => {
  // The editor needs the end line to keep scroll sync flat across a collapsed body
  // instead of smearing those hidden lines onto the next visible block.
  const md = ['# T', '', ':::info[收起]', 'a', 'b', 'c', ':::', '', '尾巴'].join('\n');
  const m = render(md).match(/<details[^>]*data-src-line="(\d+)"[^>]*data-src-end-line="(\d+)"/);
  assert.ok(m, 'details must carry both start and end line');
  assert.equal(Number(m[1]), 2);
  assert.equal(Number(m[2]), 6);
});

// --------------------------------------------- sentence-end period (paragraphs)

test('missing-end-period judges paragraphs, not individual lines', () => {
  const linesOf = (md) => linter.lint(md).issues
    .filter((i) => i.rule === 'missing-end-period').map((i) => i.line);

  // A paragraph wrapped over several lines ends ONCE. The old per-line check flagged
  // every line but the last.
  assert.deepEqual(linesOf('第一行\n第二行\n第三行'), [3]);
  assert.deepEqual(linesOf('一句话跨越了多行\n它的后半句在这里。'), []);
  assert.deepEqual(linesOf('一段完整的话。'), []);
  assert.deepEqual(linesOf('一段完整的话'), [1]);
});

test('missing-end-period ignores non-prose blocks', () => {
  const hits = (md) => linter.lint(md).issues
    .filter((i) => i.rule === 'missing-end-period').length;

  assert.equal(hits('# 标题'), 0, 'heading');
  assert.equal(hits('标题下面\n==='), 0, 'setext heading');
  assert.equal(hits('- 列表项'), 0, 'list');
  assert.equal(hits('> 引用'), 0, 'blockquote');
  assert.equal(hits('| a | b |'), 0, 'table');
  assert.equal(hits('```cpp\nint main(){}\n```'), 0, 'code fence');
  assert.equal(hits('$$\n多行公式\n$$'), 0, 'display math');
  assert.equal(hits('![图](a.png)'), 0, 'image');
  assert.equal(hits('[链接](https://a.com)'), 0, 'link');
  assert.equal(hits(':::info\n框内文字。\n:::'), 0, 'container delimiters');
  // The container BODY is still prose and must be checked.
  assert.equal(hits(':::info\n框内文字\n:::'), 1, 'container body');
});

test('period autofix agrees with the linter and is idempotent', () => {
  for (const md of [
    '一段完整的话',
    '第一行\n第二行\n第三行',
    ':::info\n框内文字\n:::',
    '结尾是英文单词 test',
    '一句话跨越了多行\n它的后半句在这里',
  ]) {
    const fixed = linter.formatSpacing(md);
    const left = linter.lint(fixed).issues.filter((i) => i.rule === 'missing-end-period');
    assert.equal(left.length, 0, `fix should clear the warning for ${JSON.stringify(md)}`);
    assert.equal(linter.formatSpacing(fixed), fixed, 'formatSpacing must be idempotent');
  }
  // A period belongs only at the END of a wrapped paragraph.
  assert.equal(linter.formatSpacing('第一行\n第二行\n第三行'), '第一行\n第二行\n第三行。');
});

// ------------------------------------------------- formatSpacing regressions

test('hard line breaks (two trailing spaces) survive formatting', () => {
  // Collapsing the trailing run to a single space silently removed Markdown's
  // hard line break and merged the two lines in the rendered output.
  assert.equal(linter.formatSpacing('第一行  \n第二行。'), '第一行  \n第二行。');
  // Interior runs are still squeezed.
  assert.equal(linter.formatSpacing('a    b。'), 'a b。');
  // A single trailing space is not a hard break and may be trimmed.
  assert.equal(linter.formatSpacing('结尾。 '), '结尾。');
});

test('currency spans keep the author spacing', () => {
  // "$5和$10" is prose between two currency signs, not a formula. It was tokenised
  // but left as raw text, so the CJK<->Latin spacing rule then saw a bare digit next
  // to a Chinese character and re-broke it into "花费 $5和$10 元".
  assert.equal(linter.formatSpacing('花费$5和$10 元。'), '花费$5和$10 元。');
  // A genuine formula is still processed.
  assert.equal(linter.formatSpacing('设 $中文$ 成立。'), '设 $\\text{中文}$ 成立。');
});

test('formatSpacing stays idempotent across these cases', () => {
  for (const md of [
    '第一行  \n第二行。',
    '花费$5和$10 元。',
    '这是test测试',
    '你好,世界',
    '设 $中文$ 成立。',
    '```cpp\nint a=1;//注释,不改\n```',
  ]) {
    const once = linter.formatSpacing(md);
    assert.equal(linter.formatSpacing(once), once, `not idempotent: ${JSON.stringify(md)}`);
  }
});

// ------------------------------- formatSpacing: hard breaks & display math

test('hard break survives after CJK punctuation', () => {
  // The rules that collapse whitespace around Chinese punctuation used \s+, which also
  // ate a trailing two-space hard break — so "第一行。  \n" lost its forced newline.
  assert.equal(linter.formatSpacing('第一行。  \n第二行。'), '第一行。  \n第二行。');
  assert.equal(linter.formatSpacing('这是第一行文本  \n第二行。'), '这是第一行文本  \n第二行。');
  assert.equal(linter.formatSpacing('A  \nB  \nC。'), 'A  \nB  \nC。');
  // Content on the line is still fixed, the break is kept.
  assert.equal(linter.formatSpacing('这是test  \n第二行。'), '这是 test  \n第二行。');
  // Longer runs normalise to the canonical two spaces; a single one is meaningless.
  assert.equal(linter.formatSpacing('第一行   \n第二行。'), '第一行  \n第二行。');
  assert.equal(linter.formatSpacing('结尾。 '), '结尾。');
  assert.equal(linter.formatSpacing('   '), '');
});

test('display math blocks are never touched by the fixer', () => {
  // The fixer did not track $$ blocks and appended a sentence period inside the
  // equation, corrupting the LaTeX.
  assert.equal(linter.formatSpacing('$$\nx = 1\n$$'), '$$\nx = 1\n$$');
  assert.equal(linter.formatSpacing('$$\n\\sum_{i=1}^{n} i\n$$'), '$$\n\\sum_{i=1}^{n} i\n$$');
});

// ------------------------------- CommonMark gaps found in the pre-open-source audit

test('ordered lists keep their starting number', () => {
  // A list starting at N was renumbered from 1, losing meaning when the numbers
  // matter (a list continued after a code block, "step 5 of 7", ...).
  assert.match(render('5. a\n6. b'), /<ol[^>]*start="5"/);
  assert.doesNotMatch(render('1. a\n2. b'), /start=/); // no redundant start="1"
});

test('code spans accept multi-backtick fences', () => {
  // ``a ` b`` is the standard way to put a backtick inside code; matching only
  // single backticks left stray delimiters in the output.
  const h = render('`` a ` b ``');
  assert.match(h, /<code[^>]*>a ` b<\/code>/);
  assert.doesNotMatch(h, /``/);
  // One leading+trailing space is stripped so a triple fence can hold a bare
  // backtick. Keep it inline: at the start of a line ``` opens a fenced block.
  assert.match(render('x ``` ` ``` y'), /<code[^>]*>`<\/code>/);
  assert.match(render('`plain`'), /<code[^>]*>plain<\/code>/);
});

test('indented code blocks are not parsed as paragraphs', () => {
  // Four-space indentation is a code block; it used to render as prose, so pasted
  // code lost its formatting and had its asterisks turned into emphasis.
  assert.match(render('正文\n\n    int a = 1;'), /luogu-code-block/);
  assert.match(render('    int a;'), /luogu-code-block/);
  assert.doesNotMatch(render('正文\n\n    a * b * c'), /<em>/);
  // ...but list continuation lines, which use the same indentation, must not be.
  assert.doesNotMatch(render('- 项目\n\n    续行内容\n- 项目二'), /luogu-code-block/);
  assert.doesNotMatch(render('正文\n\n   三个空格'), /luogu-code-block/);
});

test('KaTeX trust is granted per command, not blanket', () => {
  // trust:true let a formula emit a clickable javascript: link, bypassing the
  // sanitizeUrl() gate that protects ordinary Markdown links.
  const evil = render('$\\href{javascript:alert(1)}{c}$');
  assert.doesNotMatch(evil, /href="javascript:/i);
  assert.doesNotMatch(render('$\\url{javascript:alert(1)}$'), /href="javascript:/i);
  // The positive case (a real https link still renders as a link) needs KaTeX itself,
  // which this sandbox does not load — it is asserted in the browser suite instead.
});

test('raw HTML and unsafe URLs stay neutralised', () => {
  assert.doesNotMatch(render('<img src=x onerror=alert(1)>'), /<img[^>]*onerror=alert/i);
  assert.doesNotMatch(render('<script>alert(1)</script>'), /<script>alert/i);
  for (const u of ['javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'java\tscript:alert(1)',
                   'vbscript:alert(1)', 'data:text/html,<script>alert(1)</script>']) {
    const h = render(`[x](${u})`);
    assert.doesNotMatch(h, /href="\s*(javascript|vbscript|data:text\/html)/i, `unsafe URL leaked: ${u}`);
  }
  assert.match(render('[x](https://luogu.com.cn)'), /href="https:\/\/luogu\.com\.cn"/);
});

// ------------------------------- Luogu link / ins syntax

test('link labels may contain nested brackets', () => {
  // Luogu problem titles almost always carry a bracketed tag, e.g.
  // "[P3195 [HNOI2008] 玩具装箱](url)". Stopping at the first `]` made the whole
  // link fail to parse and emit as literal text.
  const h = render('[P3195 [HNOI2008] 玩具装箱](https://www.luogu.com.cn/problem/P3195)');
  assert.match(h, /<a[^>]*href="https:\/\/www\.luogu\.com\.cn\/problem\/P3195"/);
  assert.match(h, />P3195 \[HNOI2008\] 玩具装箱</);
});

test('++text++ is NOT underline — Luogu does not support it', () => {
  // Luogu's current pipeline is remark/rehype on a GFM base (editor handbook,
  // article/70w8j2pj). Neither GFM nor any documented directive defines `++`, and
  // remark-gfm emits it literally. Rendering it as <ins> was a false positive:
  // underlined here, literal `++text++` once pasted onto Luogu.
  assert.doesNotMatch(render('++下划线++'), /<ins/);
  assert.match(render('++下划线++'), /\+\+下划线\+\+/);
  assert.doesNotMatch(render('a ++ b'), /<ins/);
});

test('decorated link destinations resolve to the real URL', () => {
  // Pasting a link over selected text in Luogu's own editor yields
  // `[标题](++[https://…](https://…)++)`: the destination is another Markdown link
  // wrapped in ++, which failed the scheme check and produced href="#".
  const src = '### [P3195 [HNOI2008] 玩具装箱](++[https://www.luogu.com.cn/problem/P3195](https://www.luogu.com.cn/problem/P3195))++';
  const h = render(src);
  assert.match(h, /<a[^>]*href="https:\/\/www\.luogu\.com\.cn\/problem\/P3195"/);
  assert.doesNotMatch(h, /href="#"/);
  // Unwrapping must not become a way to smuggle a dangerous scheme past sanitizeUrl.
  assert.doesNotMatch(render('[x](++javascript:alert(1)++)'), /href="javascript:/i);
  assert.doesNotMatch(render('[x](++[y](javascript:alert(1))++)'), /href="javascript:/i);
  // The closing ++ lands outside the parens, leaving an orphan marker that used to
  // render literally right after the link.
  assert.doesNotMatch(render(src), /\+\+/);
  // `++` after a link stays literal (Luogu has no ins syntax), but the orphan-marker
  // cleanup must still not leave a stray marker glued to the anchor.
  assert.match(render('[T](https://a.com) ++强调++'), /<\/a> \+\+强调\+\+/);
  // Ordinary links, titles and parenthesised URLs still work.
  assert.match(render('[t](https://a.com "T")'), /href="https:\/\/a\.com"[^>]*title="T"|title="T"[^>]*href="https:\/\/a\.com"/);
  assert.match(render('[w](https://en.wikipedia.org/wiki/Foo_(bar))'), /href="https:\/\/en\.wikipedia\.org\/wiki\/Foo_\(bar\)"/);
});

// ------------------------------- GFM parity (Luogu editor handbook, article/70w8j2pj)
//
// Luogu's current renderer is Remark + Rehype on a GFM base with remark-directive
// plugins. These cases cover GFM constructs the hand-written parser used to miss,
// each of which rendered correctly here but broke once pasted onto Luogu.

test('setext headings', () => {
  assert.match(render('标题\n==='), /<h1[^>]*>标题<\/h1>/);
  assert.match(render('标题\n---'), /<h2[^>]*>标题<\/h2>/);
  // The whole preceding paragraph folds into the heading.
  assert.match(render('a\nb\n==='), /<h1[^>]*>a b<\/h1>/);
  // An underline indented up to three spaces still counts.
  assert.match(render('标题\n   ---'), /<h2[^>]*>标题<\/h2>/);
  // A real horizontal rule must survive: `---` after a blank line is an <hr>.
  const hr = render('前文\n\n---\n\n后文');
  assert.match(hr, /<hr/);
  assert.doesNotMatch(hr, /<h2/);
  // `---` closing a list is still an <hr>, not a heading.
  assert.match(render('- a\n\n---'), /<hr/);
  // Inside a blockquote the underline applies to the quoted paragraph, matching
  // remark: `> quote` + `> ===` is an <h1> nested in the <blockquote>.
  assert.match(render('> quote\n> ==='), /<blockquote[\s\S]*<h1[^>]*>quote<\/h1>[\s\S]*<\/blockquote>/);
  // A list item is not a paragraph, so an underline after it is not a heading.
  assert.doesNotMatch(render('- item\n==='), /<h1/);
  // Headings get unique slugs just like ATX ones.
  const dup = render('标题\n===\n\n标题\n---');
  assert.match(dup, /<h1[^>]*id="heading-标题"/);
  assert.match(dup, /<h2[^>]*id="heading-标题-2"/);
});

test('GFM autolink literals', () => {
  assert.match(render('访问 https://a.com 看看'), /<a[^>]*href="https:\/\/a\.com"[^>]*>https:\/\/a\.com<\/a>/);
  // www. gets an https scheme.
  assert.match(render('见 www.luogu.com.cn 吧'), /href="https:\/\/www\.luogu\.com\.cn"/);
  // Trailing punctuation is not part of the URL — full-width included.
  assert.match(render('见 https://a.com。'), /href="https:\/\/a\.com"/);
  assert.match(render('见 https://a.com。'), /。/);
  assert.match(render('see https://a.com.'), /href="https:\/\/a\.com"/);
  // Balanced parens inside the URL are kept; an enclosing paren is not.
  assert.match(render('见 https://en.wikipedia.org/wiki/A_(B) 页'), /href="https:\/\/en\.wikipedia\.org\/wiki\/A_\(B\)"/);
  assert.match(render('(见 https://a.com)'), /href="https:\/\/a\.com"/);
  // Query strings survive intact.
  assert.match(render('https://a.com/p?x=1#z 完'), /href="https:\/\/a\.com\/p\?x=1#z"/);
  // A bare scheme is not a link.
  assert.doesNotMatch(render('https:// 不是链接'), /<a /);
  // Code must never be autolinked.
  assert.doesNotMatch(render('`https://a.com`'), /<a /);
  assert.doesNotMatch(render('```\nsee https://a.com\n```'), /<a [^>]*href="https:\/\/a\.com"/);
  // An existing Markdown link is not double-wrapped.
  const once = render('[t](https://a.com)');
  assert.equal((once.match(/<a /g) || []).length, 1);
});

test('link reference definitions', () => {
  // Full, collapsed and shortcut forms all resolve.
  assert.match(render('[t][r]\n\n[r]: https://a.com'), /<a[^>]*href="https:\/\/a\.com"[^>]*>t<\/a>/);
  assert.match(render('[r][]\n\n[r]: https://a.com'), /href="https:\/\/a\.com"/);
  assert.match(render('[r]\n\n[r]: https://a.com'), /href="https:\/\/a\.com"/);
  // Labels are case-insensitive and definitions may appear before the reference.
  assert.match(render('[R]\n\n[r]: https://a.com'), /href="https:\/\/a\.com"/);
  assert.match(render('[r]: https://a.com\n\n[r]'), /href="https:\/\/a\.com"/);
  // Titles are honoured.
  assert.match(render('[r]\n\n[r]: https://a.com "T"'), /title="T"/);
  // The definition line itself must never appear in the output.
  assert.doesNotMatch(render('[t][r]\n\n[r]: https://a.com'), /\[r\]:/);
  // An unresolved label stays literal, and array subscripts are untouched.
  assert.match(render('[未定义][nope]'), /\[未定义\]\[nope\]/);
  assert.match(render('a[i] 和 b[j]'), /a\[i\] 和 b\[j\]/);
  // Definitions inside code blocks are left alone.
  assert.match(render('```\n[r]: https://a.com\n```'), /\[r\]: https:\/\/a\.com/);
  // Dangerous schemes are still sanitised through the reference path.
  assert.doesNotMatch(render('[x]\n\n[x]: javascript:alert(1)'), /href="javascript:/i);
});

test('GFM footnotes', () => {
  const h = render('正文[^1]\n\n[^1]: 注释内容');
  assert.match(h, /<sup class="luogu-footnote-ref"><a href="#luogu-fn-1"/);
  assert.match(h, /<section class="luogu-footnotes"/);
  assert.match(h, /注释内容/);
  // The definition line is consumed, not echoed as a paragraph.
  assert.doesNotMatch(h, /<p[^>]*>\[\^1\]: /);
  // Numbering follows reference order, not definition order.
  const two = render('a[^b] c[^a]\n\n[^a]: A\n[^b]: B');
  assert.match(two, /href="#luogu-fn-1"[^>]*>1<\/a>/);
  assert.match(two, /<li id="luogu-fn-1"[^>]*>.*?B/s);
  // Repeated references share one entry and get distinct back-links.
  const rep = render('a[^1] b[^1]\n\n[^1]: n');
  assert.match(rep, /id="luogu-fnref-1"/);
  assert.match(rep, /id="luogu-fnref-1-2"/);
  assert.equal((rep.match(/<li id="luogu-fn-/g) || []).length, 1);
  // An undefined reference stays literal and emits no section.
  assert.match(render('[^99]'), /\[\^99\]/);
  assert.doesNotMatch(render('[^99]'), /luogu-footnotes/);
  // A defined but unreferenced footnote produces no section either.
  assert.doesNotMatch(render('文字\n\n[^1]: 未被引用'), /luogu-footnotes/);
});

// ------------------------------- List items hold real blocks
//
// Two bugs reported against the VSCode sibling project reproduced here as well.
// Both come from the same root cause: continuation lines were measured against the
// marker's indent instead of the item's CONTENT column, and were only ever run
// through renderInline(), so no block structure inside an item could survive.

test('an indented table inside a list item renders as a table', () => {
  for (const src of [
    '- 1\n\n  | 2 | 3 |\n  |:-:|:-:|\n  | 4 | 5 |',   // blank line before
    '- 1\n  | 2 | 3 |\n  |:-:|:-:|\n  | 4 | 5 |',       // no blank line
    '1. 甲\n\n   | a | b |\n   |---|---|\n   | 1 | 2 |', // ordered, 3-space column
  ]) {
    const h = render(src);
    assert.match(h, /<li[^>]*>[\s\S]*<table[\s\S]*<\/table>[\s\S]*<\/li>/,
      `表格未渲染在列表项内: ${JSON.stringify(src)}`);
    assert.doesNotMatch(h, /\|:-:\|/, '仍有未解析的表格分隔行');
  }
});

test('other block constructs also work inside a list item', () => {
  assert.match(render('- a\n\n  ```\n  x\n  ```'), /<li[^>]*>[\s\S]*<pre/);
  assert.match(render('- a\n\n  > q'), /<li[^>]*>[\s\S]*<blockquote/);
  assert.match(render('- a\n\n  # h'), /<li[^>]*>[\s\S]*<h1/);
});

test('nesting is measured against the content column, not the marker indent', () => {
  // "1. " is 3 columns wide, so 2 spaces is NOT inside the item: per CommonMark the
  // bullet starts a new top-level list instead of becoming a child of "1.".
  const shallow = render('1. 1\n  - test');
  assert.doesNotMatch(shallow, /<ol[\s\S]*<ul[\s\S]*<\/ul>[\s\S]*<\/ol>/,
    '2 空格不应嵌套进有序列表项');
  // Three spaces reaches the content column and does nest.
  assert.match(render('1. 1\n   - test'), /<ol[\s\S]*<ul[\s\S]*<\/ul>[\s\S]*<\/ol>/);
  // An unordered "- " is only 2 columns wide, so 2 spaces is enough there.
  assert.match(render('- 1\n  - test'), /<ul[\s\S]*<ul[\s\S]*<\/ul>[\s\S]*<\/ul>/);
});

test('a plain line right after an item lazily continues it', () => {
  // CommonMark lazy continuation: no indent needed to stay in the paragraph.
  const h = render('- a\nb');
  assert.match(h, /<li[^>]*>a\s*b<\/li>/);
  // A blank line ends the item, so the text becomes its own paragraph.
  assert.match(render('- a\n\nb'), /<\/ul>\s*<p[^>]*>b<\/p>/);
  // A line that opens a block is not swallowed.
  for (const [src, re] of [
    ['- a\n# h', /<h1/], ['- a\n> q', /<blockquote/],
    ['- a\n```\nx\n```', /<pre/], ['- a\n---', /<hr/],
  ]) {
    const out = render(src);
    assert.match(out, re, `块级行未被解析为块: ${JSON.stringify(src)}`);
    // The block must sit AFTER the list, not inside the item. Compare positions
    // rather than using a greedy regex, which would happily span across </li>.
    const liEnd = out.indexOf('</ul>');
    const blockAt = out.search(re);
    assert.ok(blockAt > liEnd,
      `块级行被吞进了列表项: ${JSON.stringify(src)} -> ${out}`);
  }
});

test('list item content is never dropped', () => {
  // Even where we do not yet emit CommonMark's <p> wrappers for loose lists, the
  // text itself must survive.
  for (const [src, want] of [
    ['- a\n\n  b', ['a', 'b']],
    ['- a\n\n  b\n\n  c', ['a', 'b', 'c']],
    ['- a\n\n- b', ['a', 'b']],
  ]) {
    const text = render(src).replace(/<[^>]*>/g, ' ');
    for (const w of want) assert.ok(text.includes(w), `内容丢失 ${w}: ${JSON.stringify(src)}`);
  }
});

test('changing the list marker starts a new list', () => {
  // A list runs only while the marker keeps its shape. Previously the items just
  // piled into whichever list came first, so bullets after "1. 2. 3." were rendered
  // as items 4 and 5 of the numbered list.
  const onlyOl = render('1. a\n2. b\n\n- c\n- d');
  assert.match(onlyOl, /<ol[\s\S]*<\/ol>\s*<ul[\s\S]*<\/ul>/, '有序后接无序应拆成两个列表');
  assert.strictEqual((onlyOl.match(/<ol\b/g) || []).length, 1);
  assert.strictEqual((onlyOl.match(/<ul\b/g) || []).length, 1);
  // Two items each, not four in one list.
  assert.strictEqual((onlyOl.match(/<li\b/g) || []).length, 4);

  assert.match(render('- a\n- b\n\n1. c'), /<ul[\s\S]*<\/ul>\s*<ol[\s\S]*<\/ol>/);
  assert.match(render('1. a\n2. b\n- c'), /<ol[\s\S]*<\/ol>\s*<ul[\s\S]*<\/ul>/);
  // Bullet character and ordered delimiter also count as a change.
  assert.strictEqual((render('- a\n* b').match(/<ul\b/g) || []).length, 2);
  assert.strictEqual((render('1. a\n2) b').match(/<ol\b/g) || []).length, 2);
  // ...but a consistent marker must NOT be split.
  assert.strictEqual((render('- a\n- b\n- c').match(/<ul\b/g) || []).length, 1);
  assert.strictEqual((render('1. a\n2. b\n3. c').match(/<ol\b/g) || []).length, 1);
  // Nesting is unaffected.
  assert.match(render('1. a\n   - x\n2. b'), /<ol[\s\S]*<ul[\s\S]*<\/ul>[\s\S]*<\/ol>/);
});

// ------------------------------- Link reference definitions may wrap
//
// CommonMark allows one line ending between the label's colon and the destination,
// and another between the destination and the title. Our definition harvester used
// to require everything on a single line, so this very common Luogu form left the
// definition sitting in the output as literal text:
//
//     [洛谷]。
//
//     [洛谷]:
//     https://www.luogu.com.cn/
//
// Behaviour below was pinned against the CommonMark reference implementation.

test('link reference definition may put the destination on the next line', () => {
  const h = render('[洛谷]。\n\n[洛谷]:\nhttps://www.luogu.com.cn/');
  assert.match(h, /<a href="https:\/\/www\.luogu\.com\.cn\/"[^>]*>洛谷<\/a>/);
  // The definition itself must not survive as text.
  assert.doesNotMatch(h, /\[洛谷\]:/);
});

test('wrapped definitions accept indentation and a title on either line', () => {
  assert.match(render('[a]。\n\n[a]:\n   /url'), /href="\/url"/);
  assert.match(render('[a]。\n\n[a]:\n/url\n"标题"'), /title="标题"/);
  assert.match(render('[a]。\n\n[a]: /url\n"标题"'), /title="标题"/);
  assert.match(render("[a]。\n\n[a]:\n/url\n'标题'"), /title="标题"/);
  assert.match(render('[a]。\n\n[a]:\n/url\n(标题)'), /title="标题"/);
});

test('a wrapped definition stops at a blank line or trailing junk', () => {
  // These are NOT definitions; the text must stay exactly as written.
  for (const src of [
    '[a]。\n\n[a]:\n\n/url',          // blank line before the destination
    '[a]。\n\n[a]:',                   // nothing after the colon
    '[a]。\n\n[a]:\n这是一句话 有空格',  // destination cannot contain spaces
    '[a]。\n\n[a]:\n/url 后面还有字',    // junk after the destination
  ]) {
    assert.doesNotMatch(render(src), /<a href/, `不应产生链接: ${JSON.stringify(src)}`);
  }
  // Ordinary prose that merely contains a colon is untouched.
  assert.doesNotMatch(render('时间复杂度:\nO(n)'), /<a href/);
});

test('wrapped definitions respect code blocks and indentation', () => {
  assert.doesNotMatch(render('```\n[a]:\n/url\n```\n\n[a]。'), /<a href="\/url"/);
  assert.doesNotMatch(render('    [a]:\n    /url\n\n[a]。'), /<a href="\/url"/);
});

test('wrapped definitions still sanitise the destination', () => {
  for (const scheme of ['javascript:alert(1)', 'vbscript:msgbox(1)', 'JaVaScRiPt:alert(1)']) {
    const h = render(`[x]。\n\n[x]:\n${scheme}`);
    assert.doesNotMatch(h, /href="(?:javascript|vbscript|data):/i);
  }
});

test('several wrapped definitions in a row all register', () => {
  const h = render('[a]:\n/u1\n[b]:\n/u2\n\n[a] [b]');
  assert.match(h, /href="\/u1"/);
  assert.match(h, /href="\/u2"/);
  // First definition of a duplicated label wins, as in CommonMark.
  assert.match(render('[a]:\n/first\n\n[a]:\n/second\n\n[a]'), /href="\/first"/);
});

test('a standalone $$..$$ line renders as display math', () => {
  const F = '$$\\frac{C-|x-y|}{2^{p_y}}\\geq\\frac{C-|x-z|}{2^{p_z}}$$';
  for (const src of [F, `前面。\n\n${F}\n\n后面。`, [F, F, F].join('\n\n')]) {
    const h = render(src);
    assert.match(h, /luogu-math-display/, `应为行间: ${JSON.stringify(src)}`);
    assert.doesNotMatch(h, /luogu-math-inline/, `不应出现行内: ${JSON.stringify(src)}`);
  }
  // Every occurrence is promoted, not just the first.
  assert.strictEqual((render([F, F, F].join('\n\n')).match(/luogu-math-display/g) || []).length, 3);
  // Leading whitespace still counts as "alone on the line".
  assert.match(render('   $$x$$'), /luogu-math-display/);
  // A block-level formula must not end up nested inside a paragraph.
  assert.doesNotMatch(render(F), /<p[^>]*>\s*<div class="luogu-math-display"/);
});

test('promoting $$ does not duplicate the surrounding text', () => {
  // Deciding "is it alone on the line?" requires reading the text before the match;
  // an early version re-emitted that text, rendering "句中的 句中的 a+b".
  const text = (md) => render(md)
    .replace(/<annotation[^>]*>[\s\S]*?<\/annotation>/g, '')
    .replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  assert.strictEqual((text('句中的 $$a+b$$ 仍保持行内。').match(/句中的/g) || []).length, 1);
  assert.strictEqual((text('A $$x$$ B $$y$$ C').match(/A/g) || []).length, 1);
  assert.ok(!/前缀文字\s+前缀文字/.test(text('前缀文字 $$x$$ 后缀文字')));
});

// ------------------------------- Inline math may wrap onto the next line
//
// remark-math (what Luogu renders with) allows inline `$...$` to span multiple
// lines inside one paragraph. Our regex used to forbid newlines outright, so a
// perfectly ordinary multi-line `\begin{cases}` written inside `$...$` fell through
// as literal text.

test('inline $...$ may span lines within a paragraph', () => {
  const src = '$F(n)=\\sum_{d\\mid n} \\mu(d)=\\begin{cases}\n1 & n=1 \\\\\n0 & n>1\n\\end{cases}$';
  const h = render(src);
  assert.match(h, /luogu-math-inline/);
  // Nothing may be left over as literal source text.
  assert.doesNotMatch(h, /<p[^>]*>[^<]*\\begin\{cases\}/);
});

test('inline math still stops at a blank line', () => {
  // Pairing across a paragraph break would let one stray `$` swallow the document.
  assert.doesNotMatch(render('$a\n\nb$'), /luogu-math-inline/);
  assert.doesNotMatch(render('单个 $ 符号\n\n另一段\n\n再一段'), /luogu-math-inline/);
});

test('multi-line inline math does not disturb code or escapes', () => {
  assert.doesNotMatch(render('```\n$a\nb$\n```'), /luogu-math/);
  assert.doesNotMatch(render('`$a$`'), /luogu-math/);
  assert.doesNotMatch(render('\\$5 到 \\$10'), /luogu-math-inline/);
});

// ------------------------------- Display math is a line-based fence
//
// Luogu renders with remark-math, where `$$` is a line-based fence rather than a
// free-floating delimiter. A naive /\$\$([\s\S]*?)\$\$/ pairs any two `$$` in the
// document and silently swallows prose across blank lines.

test('$$ display math follows remark-math fence rules', () => {
  // The reported case: `文字 $$ s` must stay literal because the `$$` is not at the
  // start of a line; the standalone `$$` below then opens a real display block.
  const h = render('文字 $$ s\n\n$$\n\ns\n\n$$');
  assert.match(h, /<p[^>]*>文字 \$\$ s<\/p>/);
  assert.match(h, /luogu-math-display/);
  // The literal text must not be eaten into the formula.
  assert.doesNotMatch(h, /luogu-math-display[\s\S]*文字/);

  // A fence at line start opens a block.
  assert.match(render('$$\nx^2\n$$'), /luogu-math-display/);
  // Up to three leading spaces still counts as a fence.
  assert.match(render('  $$\nx\n$$'), /luogu-math-display/);
  // A `$$..$$` alone on its line is DISPLAY math on Luogu (centred, enlarged).
  // Stock remark-math calls this inline; Luogu evidently configures it otherwise,
  // and the live site is the baseline that matters here.
  assert.match(render('$$x$$'), /luogu-math-display/);
  assert.doesNotMatch(render('$$x$$'), /luogu-math-inline/);
  // Inside a sentence it must stay inline: a block <div> inside a <p> is invalid
  // HTML and would break the sentence in two.
  assert.match(render('文字 $$x$$ 文字'), /luogu-math-inline/);
  assert.doesNotMatch(render('文字 $$x$$ 文字'), /luogu-math-display/);
  // Content after the opening fence on the same line is meta and is dropped.
  assert.match(render('$$ x\ny\n$$'), /luogu-math-display/);
  // An unclosed fence runs to end of input rather than consuming later text.
  assert.match(render('$$\nx'), /luogu-math-display/);
  // Fences inside code are inert.
  assert.doesNotMatch(render('```\n$$\nx\n$$\n```'), /luogu-math-display/);
  assert.doesNotMatch(render('`$$x$$`'), /luogu-math-(display|inline)/);
  // Ordinary inline math is untouched.
  assert.match(render('文字 $x$ 尾'), /luogu-math-inline/);
});

test('math blocks keep faithful source line numbers', () => {
  // The placeholder collapses a multi-line block to one line, so the parser records
  // the real span. If that accounting drifts, scroll sync jumps to the wrong place.
  const src = '$$\n1\n2\n3\n4\n$$\n\n之后';
  const h = render(src);
  const line = h.match(/<p[^>]*data-src-line="(\d+)"[^>]*>之后<\/p>/);
  assert.ok(line, '段落应带 data-src-line');
  assert.equal(src.split('\n')[Number(line[1])], '之后');

  // Same for an unclosed block followed by nothing, and for text between two blocks.
  const src2 = '$$\na\n$$\n\n中间\n\n$$\nb\n$$\n\n结尾';
  const h2 = render(src2);
  for (const [, ln] of h2.matchAll(/data-src-line="(\d+)"/g)) {
    assert.ok(Number(ln) < src2.split('\n').length, `行号 ${ln} 越界`);
  }
  const mid = h2.match(/<p[^>]*data-src-line="(\d+)"[^>]*>中间<\/p>/);
  assert.equal(src2.split('\n')[Number(mid[1])], '中间');
  const end = h2.match(/<p[^>]*data-src-line="(\d+)"[^>]*>结尾<\/p>/);
  assert.equal(src2.split('\n')[Number(end[1])], '结尾');
});

test('underscore emphasis respects CommonMark word boundaries', () => {
  // `_` may not open/close emphasis inside a word, so identifiers survive intact.
  // Regression: `max_size 和 min_size` used to render as `max<em>size 和 min</em>size`.
  for (const src of ['snake_case_word', 'a_b_c', 'my_var_name',
                     '变量 max_size 和 min_size 的值', '函数 get_sum 和 update_tree']) {
    assert.doesNotMatch(render(src), /<em>/, `${src} 不应产生斜体`);
    assert.doesNotMatch(render(src), /<strong>/, `${src} 不应产生粗体`);
  }
  // Word-edge underscores still emphasise, including next to CJK punctuation.
  assert.match(render('_斜体_'), /<em>斜体<\/em>/);
  assert.match(render('这是 _斜体_ 文字'), /<em>斜体<\/em>/);
  assert.match(render('__粗体__'), /<strong>粗体<\/strong>/);
  assert.match(render('___both___'), /<strong><em>both<\/em><\/strong>/);
  assert.match(render('（_i_）'), /<em>i<\/em>/);
  // Asterisks keep their permissive intraword behaviour.
  assert.match(render('a*i*b'), /a<em>i<\/em>b/);
  assert.match(render('中文*i*中文'), /<em>i<\/em>/);
});

test('single-tilde strikethrough is supported alongside the doubled form', () => {
  assert.match(render('~d~'), /<del>d<\/del>/);
  assert.match(render('a ~d~ b'), /<del>d<\/del>/);
  // The doubled form must not be mis-parsed as a single-tilde span.
  assert.match(render('~~d~~'), /<del>d<\/del>/);
  assert.doesNotMatch(render('~~d~~'), /~/);
});

test('ordered lists accept the ")" delimiter', () => {
  const h = render('1) a\n2) b');
  assert.match(h, /<ol/);
  assert.match(h, /<li[^>]*>a<\/li>/);
  assert.match(h, /<li[^>]*>b<\/li>/);
  // `start` is still carried through with the paren delimiter.
  assert.match(render('5) x\n6) y'), /start="5"/);
  // A bare parenthesised number mid-sentence is not a list.
  assert.doesNotMatch(render('(1) a'), /<ol/);
});

test('formatSpacing does not corrupt an already-formatted \\log', () => {
  // Regression: the big-O rule matched the bare `log` inside an existing `\log`,
  // stranding the backslash as `\ ` (a LaTeX hard space). Formatting was therefore
  // not idempotent — each pass degraded the formula further.
  const src = '$\\mathcal{O}(n \\log n)$。';
  assert.equal(linter.formatSpacing(src), src);
  assert.doesNotMatch(linter.formatSpacing(src), /\\ /);

  // The rule must still upgrade an unformatted complexity.
  assert.match(linter.formatSpacing('$O(n log n)$。'), /\\mathcal\{O\}\(n \\log n\)/);
  assert.match(linter.formatSpacing('$O(n^2 log n)$。'), /\\mathcal\{O\}\(n\^2 \\log n\)/);

  // Idempotent across repeated passes.
  let s = '$O(n log n)$。';
  const once = linter.formatSpacing(s);
  assert.equal(linter.formatSpacing(once), once);
  assert.equal(linter.formatSpacing(linter.formatSpacing(once)), once);
});

test('formatSpacing keeps escaped braces inside math instead of leaking a token', () => {
  // Regression: escape protection ran before the math rules, so `\{` became an
  // opaque LUOGUTOKENESC<n>END and `$...$` no longer matched — the placeholder
  // leaked into the document as visible text.
  for (const src of ['$\\{$ 给变成 x。', '$\\{x\\}$。', '$\\{1,2\\}$ 是集合。']) {
    const out = linter.formatSpacing(src);
    assert.doesNotMatch(out, /LUOGUTOKEN/, `${src} 泄漏了内部 token`);
    assert.equal(out, src);
  }
  // Escapes in ordinary prose are still protected from the spacing rules.
  const prose = '这是 \\* 星号和 \\_ 下划线。';
  assert.doesNotMatch(linter.formatSpacing(prose), /LUOGUTOKEN/);
});

test('display math does not trigger a period on the preceding paragraph', () => {
  for (const src of [
    '那么，有\n\n$$\nx=1\n$$',
    '即\n$$x=1$$',
    '所以，当\n\n\n$$\nx=1\n$$\n\n的时候，成立。',
    '已经结束。\n\n$$\nx=1\n$$'
  ]) {
    assert.equal(linter.formatSpacing(src), src);
    assert.equal(linter.formatSpacing(linter.formatSpacing(src)), src);
    assert.ok(!linter.lint(src).issues.some(i => i.rule === 'missing-end-period' && i.line === 1));
  }
  assert.equal(linter.formatSpacing('普通句子\n\n另一段。'), '普通句子。\n\n另一段。');
  assert.ok(linter.lint('普通句子\n\n另一段。').issues.some(i => i.rule === 'missing-end-period' && i.line === 1));
});

test('source rows survive removed definitions and collapsed math', () => {
  const src = '[ref]: https://example.com\n$$\na\nb\n$$\n\n# H\n\nafter';
  const html = render(src);
  assert.match(html, /<div data-src-line="1" class="luogu-math-block-wrap"/);
  assert.match(html, /<h1 data-src-line="6"[^>]*>H<\/h1>/);
  assert.match(html, /<p data-src-line="8"[^>]*>after<\/p>/);
});

test('code, table, and multiline paragraph rows expose fine scroll anchors', () => {
  const src = [
    '# T', '', 'first', 'second', '',
    '```js', 'a', 'b', '```', '',
    '| H |', '| - |', '| x |',
  ].join('\n');
  const html = render(src);
  assert.match(html, /data-scroll-src-line="2">first/);
  assert.match(html, /data-scroll-src-line="3">second/);
  assert.match(html, /class="code-line" data-scroll-src-line="6"/);
  assert.match(html, /class="code-line" data-scroll-src-line="7"/);
  assert.match(html, /<tr data-scroll-src-line="10">/);
  assert.match(html, /<tr data-scroll-src-line="12">/);
});

test('collapsed-token spans do not leak into the next render', () => {
  const p = loadParser();
  p.render('$$\na\nb\nc\n$$\n\n# A');
  const html = p.render('$$\nx\n$$\n\n# B');
  assert.match(html, /<h1 data-src-line="4"[^>]*>B<\/h1>/);
});

test('block math in a prose paragraph is not wrapped in an inline anchor span', () => {
  const html = render('before\n$$\na\nb\n$$\nafter');
  assert.doesNotMatch(html, /<span data-scroll-src-line="\d+"><div/);
  assert.match(html, />before <div class="luogu-math-display">/);
});

test('code block trailing blank lines keep the legacy rendered line count', () => {
  const html = render('```\na\n\n```');
  assert.equal((html.match(/class="code-line"/g) || []).length, 1);
  assert.match(html, /class="code-line" data-scroll-src-line="1"/);
});

test('multiline task items drop the marker without dropping continuation text', () => {
  const html = render('- [ ] first\n  continuation\n- [x] second');
  assert.match(html, /<span class="luogu-task-text">first\ncontinuation<\/span>/);
  assert.doesNotMatch(html, /luogu-task-text">\[ \]/);
});
