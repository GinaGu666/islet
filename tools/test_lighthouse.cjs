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
      localStorage.islet_companions=JSON.stringify([{id:'a',name:'岛上',notes:[{from:'守灯人',text:'旧版待送纸条'}],model:'anthropic/claude-opus-5.5'},{id:'b',name:'守灯人',model:'anthropic/claude-opus-5.5',cards:[{id:'test',t:'旧卡',deleted_at:1,notified:true,delete_reason:'记错了'}]}]);
    });
    await p.goto('https://test.invalid/');
    await p.waitForFunction(()=>!!currentId);
    await p.evaluate(()=>openDrawer());
    assert.equal(await p.locator('#mm-note, [title="有纸条"]').count(),0);
    await p.click('#wl-open');
    await p.click('#wl-panel article:nth-of-type(2) button');
    await p.click('#dlg-btns button:first-child');
    await p.fill('#wl-input','海风有点冷');
    await p.click('#wl-list .wl-primary');
    await p.fill('#wl-input','临时留言');
    await p.click('#wl-list .wl-primary');
    await p.locator('#wl-list article').first().getByText('编辑').click();
    await p.fill('#dlg-textarea','已修改');
    await p.click('#dlg-btns button:first-child');
    assert.match(await p.innerText('#wl-list'),/已修改/);
    await p.locator('#wl-list article').first().getByText('移除').click();
    await p.click('#dlg-btns button:first-child');
    await p.waitForFunction(()=>wlOwner().lighthouse.slate.length===1);
    assert.equal(await p.evaluate(()=>activeCompanionId),'a');
    await p.reload();
    await p.waitForFunction(()=>!!currentId);
    await p.evaluate(()=>wlOpen());
    assert.match(await p.innerText('#wl-list'),/海风有点冷/);
    if(process.env.SHOT) await p.locator('#wl-home').screenshot({path:process.env.SHOT});
    await p.evaluate(()=>{wlRender(3);});
    assert.match(await p.innerText('#wl-list'),/记错了/);
    await p.evaluate(()=>{wlCount(1);wlRender(4);});
    assert.match(await p.innerText('#wl-list'),/1 回/);
    assert.equal(await p.locator('#wl-glow').count(),1);
    for (let n=1; n<=12; n++) {
      if (n>1) await p.click('button[onclick="wlCount(1)"]');
      assert.equal(await p.locator('.wl-chalk path').count(),n);
      assert.equal(await p.locator('.wl-chalk svg').count(),Math.ceil(n/5));
      assert.equal(await p.locator('.wl-chalk svg:last-child path').count(),(n-1)%5+1);
    }
    if(process.env.WALL) await p.locator('#wl-home').screenshot({path:process.env.WALL,animations:'disabled'});
    await p.evaluate(()=>{for(let i=0;i<13;i++) wlCount(-1);});
    assert.equal(await p.locator('.wl-chalk path').count(),0);
    assert.match(await p.innerText('#wl-list'),/0 回/);
    await p.evaluate(()=>renderDrawerCompanions());
    assert.match(await p.locator('#drawer-companions').textContent(), /守灯人/);
    await p.click('button[onclick="wlMove()"]');
    await p.click('#dlg-btns button:first-child');
    assert.doesNotMatch(await p.locator('#drawer-companions').textContent(), /守灯人/);
    assert.match(await p.locator('#drawer-companions').textContent(), /岛上/);
    await p.click('button[onclick="wlMove()"]');
    await p.click('#dlg-btns button:first-child');
    assert.match(await p.locator('#drawer-companions').textContent(), /守灯人/);
    assert.deepEqual(posts,[]);
    await p.evaluate(()=>{
      wlClose(); window.calls=[];
      streamCompletion=async (model,msgs,signal,reason,content)=>{
        calls.push(msgs);
        if(window.fail) return {ended:'aborted'};
        content('好'); return {ended:'done',finish:'stop'};
      };
      window.say=async (fail=false)=>{
        window.fail=fail; $('msg-input').value='你好'; sendMessage();
        while(isLoading || wlBusy.size) await new Promise(r=>setTimeout(r,10));
      };
    });
    await p.evaluate(()=>say());
    const last=()=>p.evaluate(()=>JSON.stringify(calls.at(-1)));
    assert.doesNotMatch(await last(),/海风有点冷|旧版待送纸条|刚收到的纸条/);
    await p.evaluate(()=>switchCompanion('b'));
    assert.equal(await p.evaluate(()=>{wlOwner().activeBranchId='other';const n=wlTake(currentId).length;delete wlOwner().activeBranchId;return n;}),0);
    await p.evaluate(async ()=>{
      const save = saveCurrent;
      try { saveCurrent=()=>false; await say(); } finally { saveCurrent=save; }
    });
    assert.ok(await p.evaluate(()=>!wlOwner().lighthouse.slate[0].sent));
    assert.doesNotMatch(await last(),/已修改|临时留言/);
    await p.evaluate(()=>say(true));
    assert.match(await last(),/海风有点冷/);
    assert.ok(await p.evaluate(()=>!wlOwner().lighthouse.slate[0].sent));
    await p.evaluate(()=>say());
    assert.match(await last(),/海风有点冷/);
    assert.ok(await p.evaluate(()=>!!JSON.parse(localStorage.islet_companions)[1].lighthouse.slate[0].sent));
    await p.evaluate(()=>say());
    assert.doesNotMatch(await last(),/海风有点冷/);
    await p.evaluate(()=>{showMsgMenu(currentId,0);wlKeep();wlOpen();wlRender(2);});
    assert.match(await p.innerText('#wl-list'),/你好/);
    await p.evaluate(()=>{messages.push({freeNote:'n',noteAt:1234,content:'木牌测试'});return wlRender(1);});
    assert.match(await p.innerText('#wl-list'),/木牌测试/);
    assert.deepEqual(errors,[]);
    console.log('Lighthouse browser checks passed');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
