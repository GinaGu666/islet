"""Run from repository root with Python Playwright and Chromium. No live requests."""
import os
from playwright.sync_api import sync_playwright


def isolate(route):
    if route.request.url == "https://islet.test/" and route.request.resource_type == "document":
        route.fulfill(path="index.html", content_type="text/html")
    else:
        route.abort()


def start(context):
    context.route("**/*", isolate)
    page = context.new_page()
    page.goto("https://islet.test/")
    page.wait_for_function("activeCompanionId !== null")
    return page


def restore(page, backup):
    page.evaluate("""data => {
        window.alerts = [];
        uiConfirm = async () => true;
        downloadFile = () => {};
        uiAlert = async msg => {
            alerts.push(msg);
            if (msg.includes('导入完成')) await new Promise(() => {});
        };
        importBackup({files:[new File([data], 'backup.json')]});
    }""", backup)
    page.wait_for_function("alerts.some(m => m.includes('导入完成'))")
    page.reload()
    page.wait_for_function("messages.length > 0")


with sync_playwright() as pl:
    browser = pl.chromium.launch(executable_path=os.getenv("CHROMIUM_PATH"))
    ctx = browser.new_context()
    p = start(ctx)
    p.evaluate("""async()=>{
        window.alerts=[];uiAlert=async (msg)=>alerts.push(msg);downloadFile=(name,data)=>window.tmp=data;
        const c=companions[0].id;
        await imgPut({id:'pic',blob:new Blob(['hello'],{type:'image/png'})});
        await filePut({id:'doc',name:'test',text:'abc'});
        const m={role:'user',ts:1,content:'历史',imgs:['pic'],files:[{id:'doc'}]};
        sessions.push({id:'old',companionId:c,cold:1,count:1,first:1});
        await idbPut('chunks',{id:'old',msgs:[m]});
        createSession(c);messages=[{role:'assistant',ts:3,content:'最新'}];saveCurrent();
        if(!await exportBackup())throw Error(alerts);
        window.bak=JSON.parse(await tmp.text());checkBackupRecords(bak);
        await restoreAttachments(bak.attachments);
        const assert=(v,msg)=>{if(!v)throw Error(msg)};
        const fail=async(f)=>{try{await f()}catch{return}throw Error('should fail')};
        assert(bak.attachments.files.doc.text==='abc'&&bak.sessionMsgs.old[0].content==='历史','format');
        await (await idb()).close();assert((await loadChunk('old')).length===1,'reopen');
        localStorage.islet_last_backup='prior';
        await idbDel('chunks','old');
        await fail(()=>appendToChunk('old',{role:'assistant',content:'late'}));
        assert(!await idbGet('chunks','old')&&!await exportBackup(),'missing');
        await idbPut('chunks',{id:'old',msgs:[]});assert(!await exportBackup(),'short');
        await idbPut('chunks',{id:'old',msgs:[m]});
        await idbDel('imgs','pic');assert(!await exportBackup(),'image');
        await idbDel('files','doc');await restoreAttachments({imgs:bak.attachments.imgs});
        assert(!await exportBackup()&&localStorage.islet_last_backup==='prior','file');
        const copy=structuredClone(bak);delete copy.sessionMsgs.old;await fail(()=>checkBackupRecords(copy));
        await restoreAttachments(bak.attachments);
        assert(await exportBackup(),'restore');


    }""")

    other = ctx.new_page()
    other.goto("https://islet.test/")
    other.get_by_text("小岛正在另一页使用").wait_for()
    other.close()

    restore(p, p.evaluate("JSON.stringify(bak)"))
    assert p.evaluate("""async()=>[sessions.length, messages[0]?.content,
        (await loadChunk(sessions[0].id))[0].content, (await fileGet('doc')).text]""") == [2, "最新", "历史", "abc"]
    backup = p.evaluate("""async()=>{
        downloadFile = (n,v) => window.result = v;
        if (!await exportBackup()) throw Error();
        return await result.text();
    }""")
    ctx.close()

    p = start(browser.new_context())
    restore(p, backup)
    assert p.evaluate("""async()=>{
        if((await loadChunk(sessions[0].id))[0].content!=='历史'||messages[0].content!=='最新'||(await imgGet('pic')).blob.size!==5)throw Error();
        pendingDocs=[{id:'lost',text:'test',name:'t.txt'}];filePut=async()=>{throw Error()};$('msg-input').value='hi';await sendMessage();
        if($('msg-input').value!=='hi'||!pendingDocs.length||messages.length!==1)throw Error();
        pendingDocs=[];generateAssistant=()=>{};await sendMessage();
        return [messages.length,messages.at(-1).content,loadSessionMsgs(currentId).length]

    }""") == [2, "hi", 2]
    p.evaluate("localStorage.setItem('islet_companions','{')")
    p.reload()
    p.get_by_text("已暂停启动").wait_for()
    assert p.evaluate("localStorage.islet_companions") == "{"
    browser.close()
    print("Storage checks passed")
