const {chromium} = require('playwright');
const assert = require('node:assert/strict');
const path = require('node:path');
(async () => {
  const browser = await chromium.launch({executablePath:process.env.CHROMIUM || '/usr/bin/chromium',args:['--no-sandbox']});
  try {
    const p = await browser.newPage({viewport:{width:+process.env.WIDTH || 390,height:844}});
    p.setDefaultTimeout(4000);
    const errors = [], posts = [];
    p.on('pageerror', e=>errors.push(e.message));
    let offline = false, daily = null;
    await p.route('**/*',r=>{
      const req = r.request();
      if(req.isNavigationRequest()) return r.fulfill({path:path.resolve(__dirname,'../index.html'),contentType:'text/html'});
      if(req.url()==='https://test.invalid/hill/b') {
        if (req.method()==='PUT') daily=req.postDataJSON().enabled;
        return r.fulfill({json:{ready:true,initial:daily===null,enabled:!!daily,
          notes:[{id:'today',at:1800000000000,text:'路过，想起你。'}]}});
      }
      if(req.method()==='POST') posts.push(req.url());
      if(!offline && req.url()==='https://test.invalid/notes/b') return r.fulfill({json:{notes:[
        {id:'new',text:'海风吹过书页。<b>纸条</b>',at:2000000000000},
        {id:'old',text:'旧纸条',at:1000000000000}
      ]}});
      return r.abort();
    });
    await p.addInitScript(()=>{
      localStorage.or_key='mock';
      localStorage.islet_companions=JSON.stringify([{id:'a',name:'守灯人',lighthouse:{slate:[],keeps:[],count:0}},
        {id:'b',name:'读书人',model:'anthropic/claude-opus-4.6',memSync:true}]);
    });
    await require('./islet-assets.cjs')(p, 'https://test.invalid/');
    await p.goto('https://test.invalid/');
    await p.waitForFunction(()=>!!currentId);
    await p.evaluate(()=>{
      switchCompanion('b');
      messages.push({role:'assistant',content:'旧纸条',ts:1000000000000,freeNote:'old'});
      saveCurrent(); switchCompanion('a');
      localStorage.islet_memsrv_url=location.origin;
      localStorage.islet_memsrv_key='test';
      wlOpen();
    });
    const hill = p.getByRole('button',{name:'苦甜',exact:true});
    await hill.click();
    assert.equal(await p.locator('#wl-panel article').count(),1);
    await p.click('#wl-panel article button');
    await p.click('#dlg-btns button:first-child');
    await p.waitForSelector('.paper:nth-of-type(3)');
    assert.equal(daily,true);
    await p.click('#hill-daily button');
    await p.locator('#hill-daily button').getByText('开启',{exact:true}).waitFor();
    assert.equal(daily,false);
    await p.waitForSelector('.paper:nth-of-type(3)');
    assert.match(await p.locator('.paper').first().innerText(),/<b>纸条<\/b>/);
    assert.equal(await p.locator('.paper b').count(),0);
    assert.equal(await p.evaluate(()=>activeCompanionId),'a');
    if(process.env.SHOT) await p.locator('#wl-home').screenshot({path:process.env.SHOT});
    offline = true;
    await hill.click();
    await p.getByText(/新纸条暂时没取到/).waitFor();
    assert.equal(await p.locator('.paper').count(),2);
    assert.ok(!posts.some(url=>url.includes('/notes/')));
    await p.click('#hill-move');
    await p.click('#dlg-btns button:first-child');
    await p.getByText('搬回岛上',{exact:true}).waitFor();
    await p.click('#wl-panel .wl-primary');
    assert.equal(await p.evaluate(()=>activeCompanionId),'b');
    await p.waitForSelector('#chat.hill-art');
    await p.evaluate(()=>switchCompanion('a'));
    assert.equal(await p.locator('.hill-art').count(),0);
    assert.deepEqual(errors,[]);
    console.log('Bittersweet passed');
  } finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
