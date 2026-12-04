// node tools/test_message_reactions.cjs — actual inline code, no browser or model requests.
'use strict';
const assert=require('node:assert/strict'), fs=require('node:fs'), vm=require('node:vm'), path=require('node:path');
const html=fs.readFileSync(path.join(__dirname,'../index.html'),'utf8');
function extract(a,b){const x=html.indexOf(a),y=html.indexOf(b,x+a.length);assert(x>=0&&y>x,a);return html.slice(x,y);}
(async()=>{
  const c={id:'a',name:'Saturn',lastSeen:Date.now(),cards:[]}, other={id:'b',name:'Other'};
  const initial=[{role:'user',content:'hi',ts:1},{role:'assistant',content:'原始回复🙂',ts:2},{role:'user',content:'next',ts:3}];
  const old=[{role:'assistant',content:'冷块留言',freeNote:'n1',ts:4}];
  const local=new Map(), cold=new Map([['cold',JSON.stringify(old)]]), notices=[];
  const ctx=vm.createContext({
    sessions:[{id:'hot',companionId:'a',count:3},{id:'cold',companionId:'b',cold:1,count:1}],
    companions:[c,other],currentId:'hot',messages:JSON.parse(JSON.stringify(initial)),branchBusy:false,diaryRestoring:false,
    chunkCache:new Map(),_searchCache:new Map(),toast:t=>notices.push(t),
    lsSet:(k,v)=>{local.set(k,v);return true;},genId:()=> 'legacy-id',
    loadChunk:async id=>JSON.parse(cold.get(id)),saveChunk:async(id,m)=>{cold.set(id,JSON.stringify(m));return true;},
    habitBrief:()=>'',sessionCompanion:sid=>sid==='cold'?other:c,
    memRefreshOwn:()=>{},riverUpstream:()=>0,ctxStart:()=>0,coreFreeze:new Map(),coreFreezeIdle:()=>1e9,
    companionModel:()=> 'anthropic/test',memCardsOf:()=>[],epiInjectText:()=>'',memVow:()=>false,normMemoryDate:()=>null,
    buildSystemContent:()=> 'fixed system',IMG_CTX:3,FILE_CTX:3,memCoreParts:()=>({ids:new Set()}),memRecall:()=>[],
    packSystem:s=>[{role:'system',content:s}],saveCompanions:()=>local.set('islet_companions',JSON.stringify([c,other])),
    usesCacheBreakpoints:()=>true,dayKey:d=>d.toISOString().slice(0,10),fmtStampDay:()=> 'day',
  });
  const lock=extract('  const chunkWriteJobs = new Map();','  // 生成途中换了块 / 切了角色');
  const reactions=extract('  const MESSAGE_REACTIONS =','  /* ---------- Markdown ---------- */');
  const turn=extract('  function buildTurnNotes(','  // 思考力度：');
  const build=extract('  async function buildApiMessages(','  function delay(');
  const cache=extract('  function withCacheBreakpoints(','  // 返回 {ended:');
  vm.runInContext(lock+reactions+turn+build+cache+';globalThis.api=buildApiMessages;globalThis.setReact=setMessageReaction;globalThis.cache=withCacheBreakpoints;globalThis.queue=queuedReaction;globalThis.nextReact=nextReaction;',ctx);
  const strip=m=>JSON.parse(JSON.stringify(m.map(({_tail,...rest})=>rest)));
  const baseline=await ctx.api(ctx.messages,'hot');
  for(const emoji of ['🩵','😂','🥹'])await ctx.setReact('hot',1,ctx.messages[1],emoji);
  assert.equal(ctx.messages[1].react,'🥹'); assert.equal(c.pendingReacts.length,1); assert.equal(c.pendingReacts[0].emoji,'🥹');
  assert.deepEqual(JSON.parse(local.get('islet_s_hot'))[1],{...initial[1],react:'🥹'});
  const next=await ctx.api(ctx.messages,'hot');
  assert.deepEqual(strip(next),strip(baseline),'every historical message remains identical');
  assert.equal(next[0].content,baseline[0].content,'system unchanged');
  assert.match(next.at(-1)._tail,/她刚给你的回复点了表情/); assert.match(next.at(-1)._tail,/🥹/);
  assert(!next.at(-1)._tail.includes('🩵')&&!next.at(-1)._tail.includes('😂'));
  assert.equal(c.pendingReacts.length,0);
  const wired=ctx.cache('anthropic/test',next);
  assert.equal(wired.at(-1).content[0].text,'next'); assert(wired.at(-1).content[0].cache_control); assert.match(wired.at(-1).content[1].text,/🥹/);
  assert(!JSON.stringify(await ctx.api(ctx.messages,'hot')).includes('她刚给你的回复点了表情'));
  await ctx.setReact('hot',1,ctx.messages[1],'🩵');await ctx.setReact('hot',1,ctx.messages[1],'🩵');
  assert(!Object.hasOwn(ctx.messages[1],'react'));assert.equal(c.pendingReacts.length,0);
  await ctx.setReact('cold',0,old[0],'🩵');assert.equal(JSON.parse(cold.get('cold'))[0].react,'🩵');
  assert.equal(other.pendingReacts[0].emoji,'🩵');assert.equal(c.pendingReacts.length,0);
  const continuation = await ctx.api([{role:'user',content:'earlier'},{role:'assistant',content:'unfinished'}],'cold');
  assert(!JSON.stringify(continuation).includes('她刚给你的回复点了表情'));assert.equal(other.pendingReacts.length,1);
  // A role with no user message must not drain the queue into system.
  await ctx.api(JSON.parse(cold.get('cold')),'cold');assert.equal(other.pendingReacts.length,1);
  // Storage refusal does not mutate visible messages or pending queue.
  ctx.lsSet=()=>false;assert.equal(await ctx.setReact('hot',1,ctx.messages[1],'😂'),null);assert(!ctx.messages[1].react);
  // Backup export uses raw message objects; restore stores the same fields, including old chunks.
  const raw=JSON.parse(JSON.stringify({sessionMsgs:{hot:ctx.messages,cold:JSON.parse(cold.get('cold'))},companions:[c,other]}));
  assert.equal(raw.sessionMsgs.cold[0].react,'🩵');assert.equal(raw.companions[1].pendingReacts[0].emoji,'🩵');
  ctx.localStorage={setItem:(k,v)=>local.set(k,v),getItem:k=>local.get(k),removeItem:k=>local.delete(k)};
  ctx.idbPut=async(_,rec)=>cold.set(rec.id,JSON.stringify(rec.msgs));ctx.idbGet=async(_,id)=>({msgs:JSON.parse(cold.get(id))});
  vm.runInContext(extract('  async function storeChunkHot(','  /* 导入备份：')+';globalThis.restoreHot=storeChunkHot;globalThis.restoreCold=storeChunkCold;',ctx);
  assert.equal(await ctx.restoreCold({id:'restored'},raw.sessionMsgs.cold),'cold');
  assert.equal(JSON.parse(cold.get('restored'))[0].react,'🩵');
  assert.equal(await ctx.restoreHot({id:'restored-hot'},raw.sessionMsgs.cold),'hot');
  assert.equal(JSON.parse(local.get('islet_s_restored-hot'))[0].react,'🩵');
  // Exercise the actual export and import handlers, including id remapping.
  let downloaded, importJob, reloaded=0, seq=0;
  Object.assign(ctx,{
    lsSet:(k,v)=>{local.set(k,v);return true;},loadChunk:async id=>id==='hot'?ctx.messages:JSON.parse(cold.get(id)),
    allDiaries:async()=>[],collectAttachments:async()=>({}),moments:[],quotes:[],quotePeople:[],habits:[],
    loadArenaLog:()=>[],readModelRoutes:()=>({}),readMemoryModels:()=>({}),dateStamp:()=> 'test',
    downloadFile:(_,v)=>{downloaded=v;},updateBackupHint:()=>{},
    FileReader:class {readAsText(file){this.result=file;importJob=this.onload();}},
    validateDiaryBackup:d=>d,uiConfirm:async()=>true,uiAlert:async()=>{},stopDiaryJobs:()=>{},
    HOT_CHUNKS:1,genId:()=> 'remapped-'+(++seq),restoreAttachments:async()=>{},replaceDiaryBackup:async()=>{},
    sanitizeModelRoutes:()=>({}),sanitizeMemoryModels:()=>({}),removeChunkStore:async()=>{},
    idbDel:async()=>{},location:{reload(){reloaded++;}},
  });
  vm.runInContext(extract('  async function exportBackup()','  // 归档：')+
    extract('  async function storeChunkHot(','  let sessions =')+
    ';globalThis.exportActual=exportBackup;globalThis.importActual=importBackup;',ctx);
  await ctx.exportActual();const backup=downloaded;
  assert.equal(JSON.parse(backup).sessionMsgs.cold[0].react,'🩵');
  ctx.importActual({files:[backup],value:'backup.json'});await importJob;
  assert.equal(reloaded,1);
  const restored=JSON.parse(local.get('islet_idx')).find(x=>x.companionId==='b');
  assert(restored.id.startsWith('remapped-'));
  assert.equal(JSON.parse(local.get('islet_s_'+restored.id))[0].react,'🩵');
  assert.equal(JSON.parse(local.get('islet_companions'))[1].pendingReacts[0].emoji,'🩵');
  console.log('message reactions: ok');
})().catch(e=>{console.error(e);process.exitCode=1;});
