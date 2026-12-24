"""Run at repo root with Python Playwright and Chromium. No live network."""
import os
from playwright.sync_api import sync_playwright


def isolate(route):
    if route.request.url == 'https://islet.test/seed':
        route.fulfill(body='<html></html>', content_type='text/html')
    elif route.request.url == 'https://islet.test/':
        route.fulfill(path='index.html', content_type='text/html')
    else:
        route.abort()


with sync_playwright() as pl:
    browser = pl.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH'))
    context = browser.new_context()
    context.route('**/*', isolate)
    p = context.new_page()
    p.set_default_timeout(6000)
    p.goto('https://islet.test/seed')
    js = p.evaluate
    js("""() => {
        const store = (k,v) => localStorage.setItem(k,JSON.stringify(v));
        const rows = Array.from({length:500},(_,i)=>({
          ts:i+1,role:i%2?'assistant':'user',content:'岛上'+i+' 🌙'.repeat(200)
        }));
        store('islet_companions',[{id:'a',name:'A',epis:[{sid:'old',t:'test'}]}, {id:'b',name:'B'}]);
        store('islet_idx',[
            {id:'old',first:1,count:500,companionId:'a',distilled:138},
            {id:'other',first:1,count:120,companionId:'b'},
            {id:'fork',first:1,count:201,companionId:'a',branchId:'side',forkSid:'old',forkIdx:200}
        ]);
        store('islet_s_old',rows);
        store('islet_s_other',rows.slice(0,120));
        store('islet_s_fork',rows.slice(0,201));
        localStorage.islet_cur='old';
        localStorage.islet_active_companion='a';
    }""")
    # Interrupt after the first chunk was staged, before changing the source of truth.
    p.add_init_script("""if (!sessionStorage.failed) {
        sessionStorage.failed = 1;
        const put = IDBObjectStore.prototype.put;
        IDBObjectStore.prototype.put = function(v, ...args) {
            if(this.name==='chunks' && v.id==='other') throw Error('test interruption');
            return put.call(this,v,...args);
        };
    }""")
    p.goto('https://islet.test/')
    p.get_by_text('已暂停启动').wait_for()
    assert js("!localStorage.islet_chat_layout && JSON.parse(localStorage.islet_s_old).length===500")
    p.reload()
    p.wait_for_function("currentId==='old' && messages.length===500")
    assert js("""async()=>{
        const original = localStorage.islet_s_old;
        if (JSON.stringify((await idbGet('chunks','old')).msgs)!==original ||
            sessions.length!==3 || sessions[0].distilled!==138 || sessions[2].forkIdx!==200 ||
            sessions[2].forkSid!=='old' || companions[0].epis[0].sid!=='old') return false;
        window.downloadFile=(name,blob)=>window.backup=blob;
        if(!await exportBackup())return false;
        const data=JSON.parse(await backup.text());
        checkBackupRecords(data);
        if(data.sessionMsgs.old.length!==500 || data.sessions[2].forkIdx!==200) return false;
        enterCompanion('b');
        if(messages.length!==120)return false;
        enterCompanion('a');
        generateAssistant=()=>{};
        $('msg-input').value='new'; await sendMessage(); await flushChats();
        return messages.length===1 && messages[0].content==='new' &&
            (await riverTail(currentId,500)).length===500 && localStorage.islet_s_old===original;
    }""")
    p.reload()
    p.wait_for_function("messages.length===1")
    assert js("!localStorage.islet_s_old && !localStorage.islet_s_fork && !localStorage.islet_s_other")
    assert js("""async()=>{
        await appendToChunk('other',{role:'assistant',content:'late'});
        return !localStorage.getItem(pendingPrefix+'other') && (await loadChunk('other')).length===121;
    }""")
    assert js("""async()=>{
        for (let i=0;i<199;i++) messages.push({role:'assistant',content:'test'+i,ts:Date.now()});
        saveCurrent();await flushChats();
        generateAssistant=()=>{};$('msg-input').value='next';await sendMessage();await flushChats();
        return messages.length===1 && (await riverTail(currentId,700)).length===700;
    }""")
    # Simulate termination before commit and after commit but before journal removal.
    for after_commit in [False, True]:
        js("""after=>{
            if(after) {
                const realVerify=verifyChat;
                verifyChat=async(...args)=>{await realVerify(...args);window.wrote=true;await new Promise(()=>{});};
            } else {
                commitChat=()=>new Promise(()=>{});
            }
            messages.push({role:'user',content:after?'committed':'pending'});
            saveCurrent();
            messages.push({role:'assistant',content:'reply'});
            saveCurrent();
        }""", after_commit)
        if after_commit:
            p.wait_for_function('window.wrote')
        assert js("!!localStorage.getItem(pendingPrefix+currentId)")
        p.reload()
        p.wait_for_function("currentId && messages.length>1")
        assert js("!localStorage.getItem(pendingPrefix+currentId)")
    assert js('messages.map(m=>m.content)') == ['next','pending','reply','committed','reply']
    assert js("""async()=>{
        const original=await loadChunk('old');
        if(original.length!==500 || original[499].content.indexOf('岛上499')!==0) return false;

        messages[1].content='edited';saveCurrent();
        messages.splice(2,1);saveCurrent();await flushChats();
        return JSON.stringify((await idbGet('chunks',currentId)).msgs)===JSON.stringify(messages);
    }""")
    p.reload()
    p.wait_for_function('messages.length===4')
    assert js('messages.map(m=>m.content)') == ['next','edited','committed','reply']
    assert js("""async()=>{
        const foreign = {id:currentId,rev:'external',msgs:[{content:'other tab'}]};
        await idbPut('chunks',foreign);
        messages.push({role:'user',content:'local edit'});
        saveCurrent();
        await flushChats().catch(()=>{});
        return chatFault && (await idbGet('chunks',currentId)).rev==='external' &&
            !!localStorage.getItem(pendingPrefix+currentId);
    }""")
    p.reload()
    p.get_by_text('已暂停启动').wait_for()
    print('Migration, conflict and journal checks passed')
    browser.close()
