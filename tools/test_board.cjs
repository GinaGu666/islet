// node tools/test_board.cjs
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { createShelf } = require('../server/shelf');
(async () => {
  const DATA = await fs.mkdtemp(path.join(os.tmpdir(),'islet-board-'));
  const dir = path.join(DATA,'shelf'), bookId = 'b_'+'a'.repeat(24), boardFile = path.join(dir,'board.json');
  let clock = new Date(2026,11,4,12).getTime();
  const readJson = async(f,d)=>{try{return JSON.parse(await fs.readFile(f,'utf8'));}catch(e){if(e.code==='ENOENT')return d;throw e;}};
  const writeJson = async(f,d)=>{await fs.mkdir(path.dirname(f),{recursive:true});await fs.writeFile(f,JSON.stringify(d));};
  const locks=new Map();
  const withLock=(k,fn)=>{const p=(locks.get(k)||Promise.resolve()).then(fn);locks.set(k,p.catch(()=>{}));return p;};
  const shelf=createShelf({DATA,readJson,writeJson,withLock,now:()=>clock});
  const role=(cid,name,args={})=>shelf.runTool(name,args,{cid,fromName:cid==='a'?'Saturn':cid});
  try {
    await writeJson(path.join(dir,'index.json'),[{id:bookId,title:'书名',chars:10}]);
    const a=(await role('a','board_post',{text:'第一句',bookId,from:'b',fromName:'伪造'})).id;
    const b=(await role('b','board_post',{text:'回复',replyTo:a})).id;
    const c=(await role('c','board_post',{text:'回复的回复',replyTo:b,bookId})).id;
    let rows=(await role('b','board_read')).posts;
    assert.deepEqual(rows.map(p=>p.id),[c,b,a]);
    assert.equal(rows[2].fromName,'Saturn'); assert.equal(rows[2].bookTitle,'书名');
    assert.equal((await readJson(boardFile,[]))[0].from,'a');
    assert.deepEqual((await role('b','board_read',{thread:a})).posts.map(p=>p.id),[c,b,a]);
    assert.deepEqual((await role('b','board_read',{thread:b,bookId})).posts.map(p=>p.id),[c]);
    assert.deepEqual((await role('b','board_read',{bookId})).posts.map(p=>p.id),[c,a]);
    await assert.rejects(role('a','board_post',{text:'x',replyTo:'p_'+'0'.repeat(24)}),{status:404});
    await assert.rejects(role('a','board_post',{text:'x',bookId:'b_'+'0'.repeat(24)}),{status:404});
    await assert.rejects(role('a','board_post',{text:' '.repeat(2)}),{status:400});
    await assert.rejects(role('a','board_post',{text:'x'.repeat(801)}),{status:400});
    await assert.rejects(role('a','board_read',{offset:-1}),{status:400});
    // Concurrent writes must serialize; the first post already used one slot.
    const outcomes=await Promise.allSettled(Array.from({length:31},(_,i)=>role('a','board_post',{text:'第'+i+'句'})));
    assert.equal(outcomes.filter(x=>x.status==='fulfilled').length,29);
    assert(outcomes.filter(x=>x.status==='rejected').every(x=>x.reason.status===429));
    const first=await role('a','board_read'), second=await role('a','board_read',{offset:first.nextOffset});
    assert.equal(first.posts.length,20); assert.equal(first.nextOffset,20);
    assert.equal(second.posts.length,12); assert.equal(second.nextOffset,null);
    assert.equal(new Set(first.posts.concat(second.posts).map(p=>p.id)).size,32);
    // Retention does not erase the daily rate counter.
    const seed=Array.from({length:1000},(_,i)=>({id:'p_'+i.toString(16).padStart(24,'0'),from:'seed',fromName:'seed',text:'old',replyTo:null,bookId:null,at:clock-1}));
    await writeJson(boardFile,seed);
    await assert.rejects(role('a','board_post',{text:'还想写'}),{status:429});
    const newest=(await role('b','board_post',{text:'new'})).id;
    rows=await readJson(boardFile,[]); assert.equal(rows.length,1000);
    assert.equal(rows[0].id,seed[1].id); assert.equal(rows.at(-1).id,newest);
    clock=new Date(2026,11,5,0,1).getTime();
    await role('a','board_post',{text:'新的一天'});
    await assert.rejects(shelf.route('GET',new URL('http://x/shelf/board')),{status:404});
    const owner=await shelf.route('GET',new URL('http://x/shelf'));
    assert(!Object.hasOwn(owner,'board')&&!JSON.stringify(owner).includes('新的一天'));
    console.log('board: ok');
  } finally {await fs.rm(DATA,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
