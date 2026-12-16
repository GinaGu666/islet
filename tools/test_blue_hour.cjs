const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const p = await browser.newPage({viewport:{width:+process.env.WIDTH || 390,height:844}});
    p.setDefaultTimeout(4000);
    const errors = [], posts = [];
    p.on('pageerror', e=>{errors.push(e.message); console.error(e);});
    await p.route('**/*', r=>{
      if (r.request().method()==='POST') posts.push(r.request().url());
      return r.request().isNavigationRequest() ? r.fulfill({path:path.resolve(__dirname,'../index.html'),contentType:'text/html'}) : r.abort();
    });
    await p.addInitScript(()=>{
      if(localStorage.or_key) return;
      localStorage.or_key='mock';
      localStorage.islet_companions=JSON.stringify([{id:'a',name:'岛上'},{id:'b',name:'Sol',model:'openai/gpt-5.6'}]);
    });
    await require('./islet-assets.cjs')(p, 'https://test.invalid/');
    await p.goto('https://test.invalid/');
    await p.waitForFunction(()=>!!currentId);
    await p.evaluate(()=>{
      switchCompanion('b');
      messages.push({role:'assistant',content:'一封信 <img>',ts:Date.now(),freeNote:'mail'});
      saveCurrent();switchCompanion('a');wlOpen();
    });
    await p.click('#wl-places button:last-child');
    await p.locator('#wl-panel article button').last().click();
    await p.click('#dlg-btns button:first-child');
    await p.click('#blue-move');
    await p.click('#dlg-btns button:first-child');
    assert.equal(await p.evaluate(()=>blueOwner().id),'b');
    const enter=async()=>{
      await p.click('#blue-knock');
      assert.equal(await p.locator('#blue-scene').count(),0);
      await p.click('#blue-knock');
      await p.click('#blue-lamp');
    };
    if(process.env.SHOT) await p.locator('#wl-home').screenshot({path:'/tmp/door.png'});
    await enter();
    if(process.env.SHOT) await p.locator('#wl-home').screenshot({path:'/tmp/indoors.png'});
    await p.click('#blue-embrace');
    assert.equal(await p.locator('#blue-hug').count(),1);
    const spot=name=>p.locator('#blue-scene').getByText(name,{exact:true}).click();
    await spot('窗边');
    await p.click('#blue-mail');
    assert.match(await p.innerText('.blue-paper'),/一封信 <img>/);
    await spot('门口');
    await p.fill('#blue-actions textarea','门口的字');
    await p.click('#blue-save');
    await p.getByText('离开',{exact:true}).last().click();
    await p.evaluate(()=>{blueOwner().name='改名';saveCompanions();wlOpen();});
    await enter();
    await spot('门口');
    assert.match(await p.innerText('#blue-actions'),/门口的字/);
    await spot('书桌');
    await p.click('#blue-actions .blue-chip');
    assert.equal(await p.evaluate(()=>activeCompanionId),'b');
    assert.match(await p.evaluate(()=>buildTurnNotes(currentId)),/书桌/);
    assert.doesNotMatch(await p.evaluate(()=>buildTurnNotes(currentId)),/门口的字/);
    await p.waitForSelector('#chat.blue-art');
    await p.evaluate(()=>wlOpen());
    assert.equal(await p.innerText('#blue-actions strong'),'书桌');
    await spot('门口');
    await p.click('#blue-actions .wl-row button');
    assert.doesNotMatch(await p.evaluate(()=>buildTurnNotes(currentId)),/蓝时屋/);
    await p.evaluate(()=>switchCompanion('a'));
    assert.equal(await p.locator('#chat.blue-art').count(),0);
    assert.deepEqual(posts,[]); assert.deepEqual(errors,[]);
    console.log('Blue hour passed');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
