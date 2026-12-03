// node tools/test_shelf_chat.cjs — schema parity and chat ownership / no raw shelf logs.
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
  const defs = extract('  const SHELF_READING_TOOLS =','  function activeToolDefs(');
  const ctx = vm.createContext({});
  vm.runInContext(defs+'; globalThis.defs = SHELF_READING_TOOLS;',ctx);
  assert.deepEqual(JSON.parse(JSON.stringify(ctx.defs)),TOOLS,'chat/free-reading schema parity');
  const seen = [], origin = {id:'a',name:'Saturn'}, other = {id:'b',name:'Other'};
  Object.assign(ctx,{
    sessions:[{id:'old-chat',companionId:'a'},{id:'new-chat',companionId:'b'}],
    companions:[origin,other], memSrvReady:()=>true, memSrvUrl:()=> 'https://example.test',
    memSrvKey:()=> 'test', shelfJson:(method,data)=>({method,body:JSON.stringify(data)}),
    shelfPollCount:()=>{}, AbortController, setTimeout, clearTimeout,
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
  const logCode = extract('            const shelfTool = SHELF_CHAT_NAMES.has(t.name);','            extra.push({ role:');
  ctx.t = {name:'shelf_read'}; ctx.r = result; ctx.privateDiary = false; ctx.toolLog = [];
  vm.runInContext(logCode,ctx);
  assert(!JSON.stringify(ctx.toolLog).includes('shelf secret'));
  assert.equal(ctx.toolLog[0].result,'资料仅供本轮阅读，不存正文');
  console.log('shelf chat: ok');
})().catch(e=>{console.error(e);process.exitCode=1;});
