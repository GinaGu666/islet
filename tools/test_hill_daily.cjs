const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const data = fs.mkdtempSync(path.join(require('node:os').tmpdir(),'hill-'));
const key = 'k'.repeat(30);
Object.assign(process.env,{TZ:'Asia/Taipei',DATA_DIR:data,ISLET_KEY:key,OPENROUTER_KEY:'mock',
  OPENROUTER_URL:'http://mock.invalid/',FREE_WINDOW:'0-24',FREE_MODEL:'another-reading-model'});
const {server,tick} = require('../server/server');
const real = global.fetch, calls = [];
let note = '今天的风很轻。';
global.fetch = async (url,init)=>{
  if (url !== process.env.OPENROUTER_URL) return real(url,init);
  calls.push(JSON.parse(init.body));
  if (note === null) throw Error('timeout');
  return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({note})}}]});
};
const get = async (route,body)=>{
  const r = await fetch('http://127.0.0.1:'+server.address().port+route,{
    method:body?'PUT':'GET',headers:{'X-Islet-Key':key,'Content-Type':'application/json'},body:JSON.stringify(body)
  });
  assert.equal(r.status,200); return r.json();
};
const file = path.join(data,'hill.json');
const save = obj=>fs.writeFileSync(file,JSON.stringify(obj));
const state = ()=>JSON.parse(fs.readFileSync(file));
const model = 'anthropic/claude-opus-4.6';
(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  for (const id of ['opus','other']) {
    await get('/memory/'+id,{model,freeTime:true,freeEvery:7,updatedAt:1,cards:[{t:'蓝绿色',d:1}]});
    fs.writeFileSync(path.join(data,'companions',id,'state.json'),JSON.stringify({every:7,nextAt:Date.now()+604800000}));
  }
  await tick(); assert.equal(calls.length,0);
  assert.ok((await get('/hill/opus',{enabled:true,initial:true})).enabled);
  const day = new Date().toLocaleDateString('sv-SE');
  save({...state(),day,nextAt:1});
  await Promise.all([tick(),tick(),tick()]);
  assert.equal(calls.length,1);
  assert.equal(calls[0].model,model);
  assert.equal(calls[0].tools,undefined);
  assert.equal(calls[0].plugins,undefined);
  assert.equal(calls[0].provider.allow_fallbacks,false);
  assert.ok(JSON.stringify(calls[0]).includes('蓝绿色'));
  assert.equal((await get('/hill/opus')).notes[0].text,note);
  for (const route of ['/hill/other','/notes/opus']) assert.deepEqual((await get(route)).notes,[]);
  assert.equal((await get('/memory/opus')).freeEvery,7);
  delete require.cache[require.resolve('../server/server')];
  await require('../server/server').tick();
  assert.equal(calls.length,1);
  await get('/hill/opus',{enabled:false});
  save({...state(),claimed:''}); await tick(); assert.equal(calls.length,1);
  await get('/hill/opus',{enabled:true});
  for (note of ['',null]) {
    save({...state(),claimed:''});
    const n = calls.length;
    await tick(); await tick();
    assert.equal(calls.length,n+1);
    assert.equal((await get('/hill/opus')).notes.length,1);
  }
  await get('/hill/other',{enabled:true}); await tick();
  assert.equal(calls.length,3);
  console.log('Daily hill checks passed');
})().catch(e=>{ console.error(e);process.exitCode=1; }).finally(()=>{
  server.close();fs.rmSync(data,{recursive:true,force:true});
});
