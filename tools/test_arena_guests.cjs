// 活动：岛外作品、隐藏创作过程、匿名阅读、揭晓作者。
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM || '/usr/bin/chromium', args: ['--no-sandbox']});
  try {
    const page = await browser.newPage({viewport: {width: 390, height: 844}});
    page.setDefaultTimeout(4000);
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route('**/*', r => r.request().isNavigationRequest()
      ? r.fulfill({path: path.resolve(__dirname, '../index.html'), contentType: 'text/html'})
      : r.abort());
    await page.addInitScript(() => {
      if (localStorage.or_key) return;
      localStorage.or_key = 'mock';
      localStorage.islet_companions = JSON.stringify([
        {id: 'a', name: '甲', model: 'test/a'}, {id: 'b', name: '乙', model: 'test/b'}]);
    });
    await require('./islet-assets.cjs')(page, 'https://test.invalid/');
    const load = async () => {
      await page.goto('https://test.invalid/');
      await page.waitForFunction(() => !!currentId);
      await page.evaluate(() => {
        window.leaks = []; window.prompts = []; window.failB = false;
        streamCompletion = async (model, msgs, signal, onR, onD) => {
          prompts.push(JSON.stringify(msgs));
          if (failB && model === 'test/b') return {ended: 'error', error: '拒答'};
          onD('正文来自' + model);
          await new Promise(r => setTimeout(r, 40));
          leaks.push($('arena-cards').textContent);
          return {ended: 'done'};
        };
      });
    };
    const shot = async name => { if (process.env.SHOTS) await page.screenshot({path: path.join(process.env.SHOTS, name + '.png')}); };
    const cards = () => page.locator('#arena-cards').innerText();
    const action = name => page.locator('#arena-actions').getByRole('button', {name});
    const addFile = async (name, buffer) => {
      await page.fill('#arena-ext-name', name);
      await page.setInputFiles('#arena-ext-file', {name: '诗.txt', mimeType: 'text/plain', buffer});
      await page.waitForFunction(() => $('arena-ext-picked').textContent);
      assert.doesNotMatch(await page.locator('#arena-ext-overlay').innerText(), /夏夜/);
      await page.locator('#arena-ext-overlay').getByRole('button', {name: '添加', exact: true}).click();
    };
    await load();

    // 1. 隐藏场次：GBK 文件 + 两个岛内角色，其中一个先失败
    await page.evaluate(() => { failB = true; openArena(); toggleArenaSel('a'); toggleArenaSel('b'); });
    await page.fill('#arena-theme-input', '写夏夜');
    await page.locator('#arena-setup').getByRole('button', {name: '＋ 添加岛外作品'}).click();
    await shot('form');
    await addFile('小林', Buffer.from([0xCF, 0xC4, 0xD2, 0xB9]));   // 「夏夜」的 GBK
    await page.evaluate(() => { $('arena-hidden').checked = true; });
    await page.waitForTimeout(300);
    await shot('setup');
    await page.evaluate(() => startArena());
    assert.equal(await page.evaluate(() => arena.parts[2].text), '夏夜');
    assert(await page.evaluate(() => leaks.length === 1 && leaks.every(t => !/正文|夏夜/.test(t))));
    assert.doesNotMatch(await cards(), /正文|夏夜/);
    assert.match(await cards(), /拒答/);
    assert.equal(await page.locator('#arena-judge-chips').count(), 0);
    await shot('making');

    // 2. 开始后补一份（粘贴），昵称不能重复
    await action('＋ 添加岛外作品').click();
    await page.fill('#arena-ext-name', '甲');
    await page.fill('#arena-ext-text', '晚到的<b>稿子</b>');
    await page.evaluate(() => addArenaExt());
    assert.equal(await page.evaluate(() => arena.parts.length), 3);
    await page.fill('#arena-ext-name', '小周');
    await page.evaluate(() => addArenaExt());
    assert.equal(await page.evaluate(() => arena.parts.length), 4);
    assert.doesNotMatch(await cards(), /晚到/);

    // 3. 有人没交也能先读；刷新后顺序不变
    await action('匿名阅读').click();
    await page.getByRole('button', {name: '先读', exact: true}).click();
    await page.waitForFunction(() => arenaStage(arena) === 'blind');
    const blind = await cards();
    assert.match(blind, /作品一[\s\S]*作品二[\s\S]*作品三/);
    assert.doesNotMatch(blind, /甲|乙|小林|小周|岛外/);
    await shot('blind');
    await load();
    await page.evaluate(() => { openArena(); viewArena(loadArenaLog()[0].ts); });
    assert.equal(await cards(), blind);

    // 4. 评委和盲评版看到的编号与页面一致
    await page.evaluate(() => runJudge('a'));
    const same = await page.evaluate(() => {
      const works = arenaWorks(arena);
      const expected = works.map((p, i) => '——作品' + judgeNumber(i) + '——\n' + p.text).join('\n\n');
      const shared = buildArenaShareText(true);
      return JSON.parse(prompts[0]).some(m => JSON.stringify(m).includes(JSON.stringify(expected).slice(1, -1)))
        && works.every((p, i) => shared.includes('──作品' + judgeNumber(i) + '──\n' + p.text) && arena.judge.map[i].endsWith(' = ' + p.name));
    });
    assert(same);
    assert.doesNotMatch(await cards(), /小林/);

    // 5. 揭晓后恢复署名，带阅读时的编号，之后还能补完没交的
    await action('揭晓作者').click();
    assert.match(await cards(), /小林/);
    assert.match(await cards(), /正文来自 ?test\/a/);
    const tagged = await page.evaluate(() => arenaWorks(arena).every((p, i) =>
      $('ar-text-' + arena.parts.indexOf(p)).parentElement.textContent.includes('作品' + judgeNumber(i))));
    assert(tagged);
    await shot('open');
    const numbers = await page.evaluate(() => arenaWorks(arena).map(p => p.name));
    await page.evaluate(() => continueArena());
    assert.deepEqual(await page.evaluate(() => arenaWorks(arena).map(p => p.name)), [...numbers, '乙']);

    // 6. 普通场次照旧：边写边显示，不打乱，写完直接请评委
    await page.evaluate(() => { leaks.length = 0; arenaSetupView(); arenaSel = ['a', 'b']; $('arena-hidden').checked = false; $('arena-theme-input').value = '普通'; });
    await page.evaluate(() => startArena());
    assert.match(await page.evaluate(() => leaks[1]), /正文来自 ?test\/a/);
    assert.equal(await page.evaluate(() => arena.hidden === undefined && arena.order === undefined), true);
    assert.equal(await page.locator('#arena-judge-chips').count(), 1);
    assert.equal(await page.locator('#arena-publication').count(), 1);
    assert.deepEqual(errors, []);
    console.log('arena guests: ok');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exit(1); });
