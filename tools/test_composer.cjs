// 输入框一层 / 两层的开合时序，和高度变化时的滚动位置。
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function openPage(browser, options) {
  const page = await browser.newPage({viewport: {width: 390, height: 844}, ...options});
  page.setDefaultTimeout(4000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', r => r.request().isNavigationRequest()
    ? r.fulfill({path: path.resolve(__dirname, '../index.html'), contentType: 'text/html'})
    : r.abort());
  await page.addInitScript(() => {
    localStorage.or_key = 'mock';
    localStorage.islet_companions = JSON.stringify([{id: 'a', name: '测试', model: 'test/model'}]);
  });
  await require('./islet-assets.cjs')(page, 'https://test.invalid/');
  await page.goto('https://test.invalid/');
  await page.waitForFunction(() => !!currentId);
  return {page, errors};
}
const isExpanded = page => page.evaluate(() => $('composer').classList.contains('expanded'));
const fillChat = page => page.evaluate(() => {
  const filler = document.createElement('div');
  filler.style.cssText = 'height:3000px;flex-shrink:0';
  $('chat').append(filler);
  jumpToBottom();
});
const distanceToBottom = page => page.evaluate(() => {
  const c = $('chat');
  return Math.round(c.scrollHeight - c.scrollTop - c.clientHeight);
});

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox']});
  try {
    const {page, errors} = await openPage(browser);

    // 1. 第二次松手后要重新等满 250ms，不能被第一次留下的定时器提前收起
    const states = await page.evaluate(async () => {
      const at = ms => new Promise(resolve => setTimeout(resolve, ms));
      const fire = (el, type) => el.dispatchEvent(new PointerEvent(type, {bubbles: true}));
      const expanded = () => $('composer').classList.contains('expanded');
      $('msg-input').focus();
      fire($('msg-input'), 'pointerdown');
      fire($('msg-input'), 'pointerup');
      await at(120);
      fire($('model-chip'), 'pointerdown');
      $('msg-input').blur();
      await at(100);
      fire($('model-chip'), 'pointerup');
      await at(120);
      const soonAfter = expanded();
      await at(300);
      return {soonAfter, later: expanded()};
    });
    assert.deepEqual(states, {soonAfter: true, later: false});

    // 2. 发送后马上失败：程序把光标放回来，空输入框仍要收起
    await page.click('#msg-input');
    assert.ok(await isExpanded(page));
    await page.evaluate(() => { $('msg-input').blur(); focusInputQuietly(); });
    await wait(400);
    assert.equal(await page.evaluate(() => document.activeElement.id), 'msg-input');
    assert.ok(!await isExpanded(page));

    // 有草稿时，同样的顺序要保持两层
    await page.fill('#msg-input', '还没写完');
    await page.evaluate(() => { $('msg-input').blur(); focusInputQuietly(); });
    await wait(400);
    assert.ok(await isExpanded(page));

    // 按住模型按钮还没松手时，回复正好结束：不聚焦、不收起，松手后选择页照常打开
    await page.fill('#msg-input', '');
    await page.hover('#model-chip');
    await page.mouse.down();
    await page.evaluate(() => focusInputQuietly());
    assert.notEqual(await page.evaluate(() => document.activeElement.id), 'msg-input');
    assert.ok(await isExpanded(page));
    await page.mouse.up();
    assert.ok(await page.isVisible('#picker-overlay'));
    await page.evaluate(() => closePicker());
    await page.fill('#msg-input', '还没写完');

    // 3. 真的点模型按钮，选择页要打开；在里面搜索时，回复结束不能抢走光标
    await page.click('#model-chip');
    assert.ok(await page.isVisible('#picker-overlay'));
    await page.locator('#picker-overlay input:visible').first().focus();
    await page.evaluate(() => focusInputQuietly());
    assert.notEqual(await page.evaluate(() => document.activeElement.id), 'msg-input');
    await page.evaluate(() => { closePicker(); $('msg-input').value = ''; $('msg-input').blur(); composerTyping = false; syncComposer(); });

    // 4. 在最底下时，展开和继续多打几行都留在最底下
    await fillChat(page);
    await page.click('#msg-input');
    await wait(100);
    assert.ok(await distanceToBottom(page) <= 1);
    await page.fill('#msg-input', '一\n二\n三\n四\n五');
    await wait(100);
    assert.ok(await distanceToBottom(page) <= 1);
    await page.evaluate(() => { cancelEdit(); $('msg-input').value = ''; $('msg-input').blur(); composerTyping = false; syncComposer(); });
    await wait(100);

    // 往上翻了 90px 时，点输入框不能动她的位置
    await page.evaluate(() => { const c = $('chat'); c.style.scrollBehavior = 'auto'; c.scrollTop -= 90; });
    const before = await page.evaluate(() => $('chat').scrollTop);
    await page.click('#msg-input');
    await wait(100);
    assert.ok(await isExpanded(page));
    assert.equal(await page.evaluate(() => $('chat').scrollTop), before);
    assert.deepEqual(errors, []);

    // 5. 触屏：回复结束后不碰光标，输入框收起
    const phone = await openPage(browser, {isMobile: true, hasTouch: true});
    await phone.page.tap('#msg-input');
    assert.ok(await isExpanded(phone.page));
    await phone.page.evaluate(() => { $('msg-input').blur(); focusInputQuietly(); });
    await wait(400);
    assert.notEqual(await phone.page.evaluate(() => document.activeElement.id), 'msg-input');
    assert.ok(!await isExpanded(phone.page));
    assert.deepEqual(phone.errors, []);

    // 6. 触屏：收键盘（没有点任何东西，只是失焦）要立刻收起，不等定时器
    await wait(400);
    await phone.page.tap('#msg-input');
    await wait(400);
    assert.ok(await isExpanded(phone.page));
    assert.ok(!await phone.page.evaluate(() => {
      $('msg-input').blur();
      return $('composer').classList.contains('expanded');
    }));

    // 手机上点模型：松手之后才失焦，再之后才有点击。点击送到前不能收
    await phone.page.tap('#msg-input');
    await wait(400);
    const tapOrder = await phone.page.evaluate(async () => {
      const chip = $('model-chip');
      const expanded = () => $('composer').classList.contains('expanded');
      const fire = type => chip.dispatchEvent(new PointerEvent(type, {bubbles: true, pointerType: 'touch'}));
      fire('pointerdown');
      fire('pointerup');
      $('msg-input').blur();
      const beforeClick = expanded();
      chip.click();
      await new Promise(resolve => setTimeout(resolve, 30));
      return {beforeClick, afterClick: expanded(), picker: $('picker-overlay').classList.contains('show')};
    });
    assert.deepEqual(tapOrder, {beforeClick: true, afterClick: false, picker: true});
    assert.deepEqual(phone.errors, []);

    console.log('Composer checks passed');
  } finally {
    await browser.close();
  }
})().catch(e => { console.error(e); process.exit(1); });
