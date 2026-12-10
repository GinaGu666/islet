// Run with Playwright and its Chromium and WebKit browsers installed.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium, webkit, devices } = require('playwright');

const island = pathToFileURL(path.join(__dirname, '..', 'index.html')).href;
const prefix = '第一行保留\n';
const excerpt = '选这里🙂\n也选这行';
const text = prefix + excerpt + '\n最后一行';

async function openSelection(page, content = text) {
  await page.goto(island);
  await page.evaluate(content => {
    apiKey = 'test-only';
    showMain();
    messages = [{ role: 'assistant', content, time: '12:00', ts: Date.now() }];
    saveCurrent();
    renderAll();
    showMsgMenu(currentId, 0);
  }, content);
  await page.locator('#msgmenu-overlay.show #mm-select').click();
  const field = page.locator('#msgselect-overlay.show #mm-select-text');
  await field.waitFor();
  await page.waitForFunction(() => {
    const sheet = document.querySelector('#msgselect-overlay .sheet');
    return new DOMMatrix(getComputedStyle(sheet).transform).m42 === 0;
  });
  return field;
}

async function pointAt(page, offset) {
  return page.evaluate(offset => {
    const field = document.getElementById('mm-select-text');
    const walker = document.createTreeWalker(field, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (offset > node.length) { offset -= node.length; continue; }
      const afterCharacter = offset === node.length || node.data[offset] === '\n';
      const first = afterCharacter ? offset - 1 : offset;
      const rectRange = document.createRange();
      rectRange.setStart(node, first);
      rectRange.setEnd(node, first + 1);
      const rect = rectRange.getBoundingClientRect();
      return { x: afterCharacter ? rect.right - 0.3 : rect.left + 0.3, y: rect.top + rect.height / 2 };
    }
    throw new Error('Expected a caret position within the message');
  }, offset);
}

async function verifyReactionAccess(page) {
  const reply = page.locator('#chat .msg.ai');
  const body = reply.locator('.ai-text');
  const bar = reply.locator('.reply-actions');
  const menu = page.locator('#msgmenu-overlay.show');
  const picker = menu.locator('#mm-reactions');
  const storedReaction = () => page.evaluate(() => loadSessionMsgs(currentId)[0].react);

  assert.equal(await bar.isVisible(), false);
  await body.tap();
  assert.equal(await bar.isVisible(), true, 'short tap still opens the inline actions');

  async function openReactionMenu() {
    await body.evaluate(el => {
      const rect = el.getBoundingClientRect();
      const press = new Event('touchstart', { bubbles: true });
      Object.defineProperty(press, 'touches', { value: [{ clientX: rect.left + 10, clientY: rect.top + 10 }] });
      el.dispatchEvent(press);
    });
    await menu.waitFor();
    await body.evaluate(el => el.dispatchEvent(new Event('touchend', { bubbles: true, cancelable: true })));
    assert.equal(await menu.locator('#mm-select').isVisible(), true, 'Select is still available alongside reactions');
    await menu.locator('#mm-react').tap();
    return picker.getByRole('button', { name: '🩵', exact: true });
  }

  let heart = await openReactionMenu();
  assert.equal(await heart.getAttribute('aria-pressed'), 'false');
  await heart.tap();
  await bar.getByRole('button', { name: /当前表情 🩵/ }).waitFor();
  assert.equal(await storedReaction(), '🩵');
  heart = await openReactionMenu();
  assert.equal(await heart.getAttribute('aria-pressed'), 'true');
  await heart.tap();
  await page.waitForFunction(() => !$('msgmenu-overlay').classList.contains('show'));
  assert.equal(await storedReaction(), undefined);
  assert.equal(await bar.isVisible(), false, 'unreacted replies return to the compact layout');
}

async function verify(browser, mobile) {
  try {
    const page = await browser.newPage(mobile ? { ...devices['iPhone 13'] } : {});
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route(/^https?:/, route => route.abort());
    await page.addInitScript(() => {
      localStorage.setItem('or_key', 'test-only');
      Object.defineProperty(navigator, 'clipboard', {
        value: { writeText: async value => { window.copiedExcerpt = value; } },
      });
    });
    let field = await openSelection(page);
    const start = await pointAt(page, prefix.length);
    const end = await pointAt(page, prefix.length + excerpt.length);
    if (mobile) {
      await page.touchscreen.tap(end.x, end.y);
      assert.match(await page.locator('#mm-select-hint').textContent(), /起点已选/);
      await page.touchscreen.tap(start.x, start.y);
      assert.equal(await field.locator('mark').textContent(), excerpt);
    } else {
      await page.mouse.move(start.x, start.y);
      await page.mouse.down();
      await page.mouse.move(end.x, end.y, { steps: 12 });
      await page.mouse.up();
      assert.equal(await page.evaluate(() => String(window.getSelection())), excerpt);
    }
    await page.locator('#mm-copy-selection').click();
    assert.equal(await page.evaluate(() => window.copiedExcerpt), excerpt);

    if (mobile) {
      await page.getByRole('button', { name: '完成', exact: true }).click();
      await verifyReactionAccess(page);
      const middle = Array(90).fill('跨屏保留').join('\n');
      const longText = prefix + middle + '\n到这里结束🙂\n最后一行';
      const targetEnd = longText.indexOf('\n最后一行');
      field = await openSelection(page, longText);
      const top = await pointAt(page, prefix.length);
      await page.touchscreen.tap(top.x, top.y);
      await field.evaluate(el => { el.scrollTop = el.scrollHeight; });
      const bottom = await pointAt(page, targetEnd);
      await page.touchscreen.tap(bottom.x, bottom.y);
      assert.equal(await field.locator('mark').textContent(), longText.slice(prefix.length, targetEnd));
      await page.locator('#mm-copy-selection').click();
      assert.equal(await page.evaluate(() => window.copiedExcerpt), longText.slice(prefix.length, targetEnd));
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
}

(async () => {
  await verify(await webkit.launch(), true);
  await verify(await chromium.launch(), false);
  console.log('PASS: real WebKit touch selection across lines and screens, Chromium drag selection, exact partial copy, and reactions from both mobile entry points');
})().catch(error => { console.error(error); process.exitCode = 1; });
