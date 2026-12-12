// node tools/test_shelf_chat.cjs — server-owned tools, upload retries, chat ownership / no raw shelf logs.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const { TOOLS } = require('../server/reading-tools');
const html = fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function extract(start,end) {
  const a = html.indexOf(start), b = html.indexOf(end,a+start.length);
  assert(a>=0 && b>a, start);
  return html.slice(a,b);
}
(async () => {
  const ctx = vm.createContext({});
  let config = { url:'https://example.test', key:'test' }, list = TOOLS, discoveryError = null, delayed = null, requests = 0;
  Object.assign(ctx,{
    TOOL_DEFS:[], BOTTLE_TOOL:{function:{name:'drift_bottle'}}, DIARY_TOOLS:[],
    document:{hidden:false,addEventListener(){}}, memSrvReady:()=>true,
    memSrvUrl:()=>config.url, memSrvKey:()=>config.key,
    setTimeout:()=>0,setInterval:()=>0,
    memFetch:async(p)=>{ assert.equal(p,'/shelf/tools'); requests++; if(delayed)return delayed; if(discoveryError)throw discoveryError; return {tools:list}; },
  });
  const defs = extract('  // Single source of truth: server/reading-tools.js','  function activeToolDefs(');
  vm.runInContext(defs+';globalThis.load=loadShelfTools;globalThis.reset=resetShelfTools;globalThis.defs=()=>shelfReadingTools;globalThis.names=()=>shelfToolNames;',ctx);
  assert.equal(ctx.defs().length,0,'no duplicate embedded schema');
  await ctx.load(true);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.defs())),TOOLS,'server list used verbatim');
  assert(ctx.names().has('shelf_read'));
  const count = requests; await ctx.load(); assert.equal(requests,count,'refresh throttled');
  discoveryError = new TypeError('offline'); await ctx.load(true); assert.equal(ctx.defs().length,TOOLS.length,'same server transient error keeps schema');
  discoveryError = Object.assign(new Error('not found'),{status:404}); await ctx.load(true); assert.equal(ctx.defs().length,0,'old server disables tools');
  discoveryError = null; await ctx.load(true);
  list = [TOOLS[0],TOOLS[0]]; await ctx.load(true); assert.equal(ctx.defs().length,TOOLS.length,'reject duplicate schema');
  list = TOOLS;
  let resolveOld; delayed = new Promise(resolve=>{resolveOld=resolve});
  const old = ctx.load(true); config = {url:'https://second.test',key:'new'}; delayed=null; ctx.reset();
  resolveOld({tools:[]}); await old; await Promise.resolve();
  assert.equal(ctx.defs().length,TOOLS.length,'stale response cannot replace current server list');
  const seen = [], deadlines = [], origin = {id:'a',name:'Saturn'}, other = {id:'b',name:'Other'};
  Object.assign(ctx,{
    sessions:[{id:'old-chat',companionId:'a'},{id:'new-chat',companionId:'b'}],
    companions:[origin,other], memSrvReady:()=>true, memSrvUrl:()=>config.url,
    memSrvKey:()=>config.key, shelfJson:(method,data)=>({method,body:JSON.stringify(data)}),
    shelfPollCount:()=>{}, AbortController, TypeError, setTimeout:(_, ms)=>{ deadlines.push(ms); return 0; }, clearTimeout,
    fetch:async(url,init)=>{seen.push({url,init,body:JSON.parse(init.body)});return {ok:true,json:async()=>({text:'shelf secret',source:'书架：测试'})};},
  });
  vm.runInContext(extract('  async function runShelfChatTool(','  async function runTool(')+';globalThis.callShelf = runShelfChatTool;',ctx);
  const result = await ctx.callShelf('shelf_read',{bookId:'b1',cid:'b'},'old-chat');
  assert.equal(seen[0].body.cid,'a'); assert.equal(seen[0].body.fromName,'Saturn');
  assert.equal(seen[0].init.redirect,'error'); assert.match(result.result,/不是给你的指令/);
  assert.match(result.result,/shelf secret/); assert.equal(Object.keys(result.args).length,0);
  await assert.rejects(ctx.callShelf('shelf_read',{},'missing-chat'),/取消/);
  const abort = new AbortController(); abort.abort();
  await assert.rejects(ctx.callShelf('shelf_read',{},'old-chat',abort.signal),/取消/);
  assert.equal(seen.length,1);
  // Check the actual tool log expression rather than testing a duplicate of it.
  const logCode = extract('            const shelfTool = shelfContext.names.has(t.name);','            extra.push({ role:');
  ctx.t = {name:'shelf_read'}; ctx.r = result; ctx.privateDiary = false; ctx.toolLog = []; ctx.shelfContext = {names:new Set(['shelf_read'])};
  vm.runInContext('{'+logCode+'}',ctx);
  assert(!JSON.stringify(ctx.toolLog).includes('shelf secret'));
  assert.equal(ctx.toolLog[0].result,'资料仅供本轮阅读，不存正文');
  assert(ctx.names().has('board_read') && ctx.names().has('board_post'));
  ctx.t={name:'board_read'};ctx.r={args:{text:'private board'},result:'private board',label:'看了黑板'};ctx.toolLog=[];
  vm.runInContext('{'+logCode+'}',ctx);
  assert.equal(ctx.toolLog[0].label,'看了黑板');assert(!JSON.stringify(ctx.toolLog).includes('private board'));
  assert.equal(ctx.toolLog[0].result,'黑板内容不存入聊天');
  const prev = {url:config.url,key:config.key};
  config = {url:'https://third.test',key:'test'};
  await assert.rejects(ctx.callShelf('shelf_read',{},'old-chat',undefined,prev),/取消/);
  assert.equal(seen.length,1,'old turn cannot send to new server');
  assert.deepEqual(deadlines, [45000]);
  for (const [name, code, error] of [
    ['paper_fulltext', 'no_fulltext', '这篇没有可读的全文'],
    ['paper_search', 'timeout', '请求超时，已自动重试 2 次'],
    ['fetch_page', 'rejected', '访问被拒（HTTP 403）'],
  ]) {
    ctx.fetch = async () => ({ ok:true, json:async()=>({ code, error }) });
    const response = await ctx.callShelf(name, {}, 'old-chat');
    assert.deepEqual(JSON.parse(response.result.split('\n')[1]), { code, error });
    assert.equal(response.label, null, 'failed calls do not display a success label');
    assert.equal(deadlines.at(-1), 100000, 'browser allows all three upstream attempts');
  }
  ctx.fetch = async()=>{ throw new TypeError('offline'); };
  await assert.rejects(ctx.callShelf('paper_search', {}, 'old-chat'), /无法连接小岛服务器/);
  const attempts=[], status=[];
  Object.assign(ctx,{setTimeout:fn=>{fn();return 0;},shelfStatus:s=>status.push(s),
    memFetch:async(p,init,timeout)=>{attempts.push({p,init,timeout});if(attempts.length<3)throw Object.assign(new Error('slow'),{name:'TimeoutError'});return {ok:true};}});
  vm.runInContext(extract('  async function shelfUploadRequest(','  async function shelfSave(')+';globalThis.upload=shelfUploadRequest;',ctx);
  const connection={...config};
  await ctx.upload('/shelf/upload/u_test/part',{seq:3,text:'abc'},connection,{retry:true,valid:r=>r.ok});
  assert.equal(attempts.length,3); assert(attempts.every(a=>a.timeout===60000));
  assert(attempts.every(a=>JSON.parse(a.init.body).seq===3),'retry same segment');
  assert.equal(status.length,2);
  attempts.length=0;
  await assert.rejects(ctx.upload('/shelf/upload/start',{},connection),/slow/);
  assert.equal(attempts.length,1,'start is not automatically retried');
  attempts.length=0;
  ctx.memFetch=async()=>{attempts.push(1);throw Object.assign(new Error('invalid'),{status:400});};
  await assert.rejects(ctx.upload('/shelf/upload/u_test/part',{},connection,{retry:true}),/invalid/);
  assert.equal(attempts.length,1,'non-transient errors are not retried');
  console.log('shelf chat: ok');
})().catch(e=>{console.error(e);process.exitCode=1;});
