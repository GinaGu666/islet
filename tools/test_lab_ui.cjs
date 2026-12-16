// NODE_PATH=<directory containing playwright> node tools/test_lab_ui.cjs
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.route('**/*', (r) =>
      r.request().url() === 'https://islet.test/'
        ? r.fulfill({
            contentType: 'text/html',
            body: fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8'),
          })
        : r.abort(),
    );
    await require('./islet-assets.cjs')(page, 'https://islet.test/');
    await page.goto('https://islet.test/', { waitUntil: 'domcontentloaded' });
    const result = await page.evaluate(async () => {
      const chart = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
      renderRange(
        [{ role: 'assistant', content: '公开摘要', labChart: chart, freeNote: 'lab_1' }],
        's',
        0,
        1,
        document.getElementById('chat'),
      );
      const image = document.querySelector('img[alt="研究室分享的图表"]');
      await image.decode();
      localStorage.setItem('islet_memsrv_url', 'https://mock.invalid');
      localStorage.setItem('islet_memsrv_key', 'mock');
      sessionCompanion = (s) => ({ id: s });
      labOwner = 'alpha';
      shelfReadingTools = [{ function: { name: 'research_visit' } }];
      return ['alpha', 'beta'].map((s) => activeToolDefs(s).some((t) => t.function.name === 'research_visit'));
    });
    assert.deepEqual(result, [true, false]);
    assert.deepEqual(errors, []);
    console.log('lab phone UI: ok');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
