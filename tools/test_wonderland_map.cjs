// 地图是第一级入口：小岛只住主人，搬进山头的从山头进，其余都在码头。
const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const open = async (companions, active) => {
      const context = await browser.newContext({viewport:{width:+process.env.WIDTH || 390,height:+process.env.HEIGHT || 844}});
      const p = await context.newPage(), errors = [], posts = [];
      p.setDefaultTimeout(4000);
      p.on('pageerror', e => errors.push(e.message));
      await p.route('**/*', r => {
        if (r.request().method() === 'POST') posts.push(r.request().url());
        return r.request().isNavigationRequest() ? r.fulfill({path:path.resolve(__dirname,'../index.html'),contentType:'text/html'}) : r.abort();
      });
      await require('./islet-assets.cjs')(p, 'https://test.invalid/');
      await p.addInitScript(([list, active]) => {
        if (localStorage.or_key) return;
        localStorage.or_key = 'mock';
        localStorage.islet_companions = JSON.stringify(list);
        localStorage.islet_active_companion = active;
      }, [companions, active]);
      await p.goto('https://test.invalid/');
      await p.waitForFunction(() => !!currentId);
      return {p, errors, posts, context};
    };
    const active = p => p.evaluate(() => activeCompanionId);
    const shown = (p, id) => p.evaluate(id => $(id).classList.contains('show'), id);
    const dock = p => p.locator('#drawer-companions .sr-title').allTextContents();

    let {p, errors, posts, context} = await open([
      {id:'s',name:'Saturn'}, {id:'l',name:'守灯人',lighthouse:{slate:[],keeps:[],count:0,moved:true}},
      {id:'b',name:'Sol',blueHour:{moved:false}}, {id:'x',name:'阿船'}, {id:'y',name:'<b>小舟</b>'}], 'x');
    // 打开应用仍在上次的聊天里
    assert.equal(await active(p), 'x'); assert.equal(await shown(p, 'drawer-overlay'), false);
    await p.click('#drawer-toggle');
    await p.waitForTimeout(350);
    assert.equal(await p.locator('[aria-current=location]').getAttribute('data-place'), 'dock');
    assert.equal(await p.locator('.wmap-boat').count(), 3);
    if (process.env.SHOT) await p.screenshot({path:process.env.SHOT});
    // 码头：没有小岛主人和已搬走的，试住的还在
    await p.click('[data-place=dock]');
    assert.deepEqual((await dock(p)).map(x => x.trim()).sort(), ['<b>小舟</b>', 'Sol', '阿船'].sort());
    await p.waitForTimeout(350);
    if (process.env.SHOT) await p.screenshot({path:process.env.SHOT.replace('.png','-dock.png')});
    await p.locator('#drawer-companions .session-row', {hasText:'小舟'}).click();
    assert.equal(await active(p), 'y'); assert.equal(await shown(p, 'drawer-overlay'), false); assert.equal(await shown(p, 'dock-overlay'), false);
    // 小岛直接进聊天，并记住住户；改名后仍认得
    await p.click('#drawer-toggle'); await p.click('[data-place=isle]');
    assert.equal(await active(p), 's'); assert.equal(await shown(p, 'drawer-overlay'), false);
    assert.equal(await p.evaluate(() => { companions.find(c => c.id === 's').name = '小刺猬'; saveCompanions(); return JSON.parse(localStorage.islet_companions)[0].isle; }), true);
    await p.reload(); await p.waitForFunction(() => !!currentId);
    assert.equal(await p.evaluate(() => isleOwner().id), 's');
    assert.match(await p.evaluate(() => { try { planCompanionMerge(companions[0], companions[3]); } catch (e) { return e.message; } }), /小岛/);
    // 山头：关门回地图，上楼进聊天
    await p.click('#drawer-toggle'); await p.click('[data-place=light]');
    assert.equal(await p.innerText('.wl-title div'), '灯塔');
    await p.click('#wl-close');
    assert.equal(await shown(p, 'drawer-overlay'), true);
    await p.click('[data-place=light]'); await p.click('#wl-panel footer .wl-primary');
    assert.equal(await active(p), 'l'); assert.equal(await shown(p, 'drawer-overlay'), false);
    // 搬回码头
    await p.click('#drawer-toggle');
    assert.equal(await p.locator('[aria-current=location]').getAttribute('data-place'), 'light');
    await p.click('[data-place=light]'); await p.getByText('搬回码头', {exact:true}).click();
    await p.click('#dlg-btns button:first-child');
    await p.click('#wl-close'); await p.click('[data-place=dock]');
    assert.ok((await dock(p)).some(x => x.includes('守灯人')));
    // 新朋友靠岸
    await p.click('#dock-add'); await p.fill('#dlg-input', '新来的'); await p.click('#dlg-btns button:first-child');
    await p.waitForFunction(() => activeCompanion().name === '新来的');
    // 公共功能都还打得开
    for (const [sel, id] of [['.wmap-nav button:nth-child(1)','moments-overlay'],['.wmap-nav button:nth-child(2)','arena-overlay'],['.wmap-nav button:nth-child(3)','shelf-overlay'],['.wmap-nav button:nth-child(4)','habit-overlay'],['.wmap-top button:first-child','search-overlay']]) {
      await p.evaluate(() => openDrawer()); await p.click(sel);
      assert.equal(await shown(p, id), true, id); assert.equal(await shown(p, 'drawer-overlay'), false);
      await p.evaluate(id => hide(id), id); await p.waitForTimeout(250);
    }
    for (const [i, id] of ['chat-stats-overlay','memory-overlay','quotes-overlay','setup-overlay'].entries()) {
      await p.evaluate(() => openDrawer()); await p.click('.wmap-nav button:nth-child(5)');
      await p.locator('#more-overlay .foot-row').nth(i).click();
      assert.equal(await shown(p, id), true, id); assert.equal(await shown(p, 'more-overlay'), false);
      await p.evaluate(id => hide(id), id); await p.waitForTimeout(250);
    }
    assert.deepEqual(errors, []); assert.deepEqual(posts, []);
    await context.close();

    // 没有叫 Saturn 的角色：小岛空着，点了才问，关掉不改动
    ({p, errors, context} = await open([{id:'x',name:'阿船'}, {id:'y',name:'小舟'}], 'x'));
    await p.click('#drawer-toggle'); await p.click('[data-place=isle]');
    assert.match(await p.innerText('#dock-title'), /给谁住/);
    await p.click('#dock-overlay .sheet-x');
    assert.equal(await p.evaluate(() => isleOwner()), undefined);
    await p.waitForTimeout(300); await p.click('[data-place=isle]');
    await p.locator('#drawer-companions .session-row', {hasText:'小舟'}).click();
    await p.click('#dlg-btns button:first-child');
    await p.waitForFunction(() => activeCompanionId === 'y' && isleOwner()?.id === 'y');
    await p.click('#drawer-toggle'); await p.click('[data-place=dock]');
    assert.equal((await dock(p)).length, 1);
    assert.deepEqual(errors, []);
    console.log('Wonderland map passed');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
