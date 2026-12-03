// node tools/test_shelf.cjs — no network services, credentials or dependencies.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
(async () => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'islet-shelf-'));
  process.env.DATA_DIR = dir;
  process.env.ISLET_KEY = 'test-only-shelf-key-at-least-24';
  process.env.ALLOWED_ORIGIN = 'https://example.test';
  const { server } = require('../server/server');
  const { createShelf, TTL, MAX_PART } = require('../server/shelf');
  try {
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + server.address().port;
    async function call(method, p, body, status = 200, auth = true) {
      const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Islet-Key': auth ? process.env.ISLET_KEY : 'wrong' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
      const data = await res.json();
      assert.equal(res.status, status, method + ' ' + p + ' ' + JSON.stringify(data).slice(0, 200));
      return data;
    }
    for (const [m,p] of [['GET','/shelf'],['GET','/shelf/search?q=x'],['POST','/shelf/upload/start'],['POST','/shelf/upload/u_fake/part'],['POST','/shelf/upload/u_fake/finish'],['PATCH','/shelf/books/b_fake'],['DELETE','/shelf/books/b_fake'],['GET','/shelf/books/b_fake/read'],['POST','/shelf/asks'],['PATCH','/shelf/asks/a_fake']]) await call(m,p,undefined,401,false);
    const cors = await fetch(base + '/shelf/books/test', { method: 'OPTIONS', headers: { Origin: 'https://example.test', 'Access-Control-Request-Method': 'PATCH' } });
    assert.equal(cors.status, 204); assert.match(cors.headers.get('access-control-allow-methods'), /PATCH/);
    const start = (parts,chars) => call('POST','/shelf/upload/start',{parts,chars});
    await call('POST','/shelf/upload/start',{parts:1,chars:3000001},400);
    const {ask} = await call('POST','/shelf/asks',{from:'saturn',fromName:'Saturn',what:'一篇论文',why:'想读'});
    for (let i=0;i<9;i++) await call('POST','/shelf/asks',{from:'saturn',what:'paper '+i});
    await call('POST','/shelf/asks',{from:'saturn',what:'too many'},429);
    const other = (await call('POST','/shelf/asks',{from:'other',what:'另一本'})).ask;
    await call('PATCH','/shelf/asks/'+other.id,{status:'dropped',reason:'找不到'});
    const pieces = ['Chapter 1\n你好🙂\n','reward and [test]. ','x'.repeat(6500)];
    const full = pieces.join('');
    const {uploadId:u} = await start(pieces.length,full.length);
    const part = (seq,text,status=200) => call('POST','/shelf/upload/'+u+'/part',{seq,text},status);
    const finish = (status=200) => call('POST','/shelf/upload/'+u+'/finish',{title:'Reward paper',author:'A',kind:'paper',askId:ask.id,sections:[{title:'Chapter 1',start:0}]},status);
    await part(2,pieces[2]); await part(0,pieces[0]); await finish(409);
    await part(1,pieces[1]); await part(1,pieces[1]); await part(3,'bad',400);
    const {book} = await finish(); assert.equal(book.chars,full.length);
    assert.equal((await finish()).book.id,book.id,'finish retry');
    const listing = await call('GET','/shelf');
    assert.equal(listing.books.length,1); assert(!Object.hasOwn(listing.books[0],'text'));
    assert.equal(listing.asks.find(a=>a.id===ask.id).bookId,book.id);
    assert.equal(listing.asks.find(a=>a.id===ask.id).status,'done');
    assert.equal(listing.asks.find(a=>a.id===other.id).reason,'找不到');
    await call('POST','/shelf/asks',{from:'saturn',what:'slot released'});
    const read = '/shelf/books/'+book.id+'/read';
    const first = await call('GET',read+'?start=0&len=99999'); assert.equal(first.text,full.slice(0,6000)); assert.equal(first.next,6000);
    const rest = await call('GET',read+'?start=6000'); assert.equal(first.text+rest.text,full); assert.equal(rest.next,null);
    assert.equal((await call('GET',read+'?start=99999')).text,'');
    await call('GET',read+'?start=-1',undefined,400); await call('GET',read+'?len=0',undefined,400);
    await call('GET','/shelf/books/b_fake/read',undefined,404);
    assert.equal((await call('GET','/shelf/search?q=Reward')).hits[0].bookId,book.id);
    assert((await call('GET','/shelf/search?q='+encodeURIComponent('[test]')+'&bookId='+book.id)).hits.some(h=>h.start===full.indexOf('[test]')));
    await call('PATCH','/shelf/books/'+book.id,{title:'Renamed'});
    assert.equal((await call('GET','/shelf')).books[0].title,'Renamed');
    const large = (await start(1,MAX_PART+1)).uploadId;
    await call('POST','/shelf/upload/'+large+'/part',{seq:0,text:'x'.repeat(MAX_PART+1)},413);
    const wrong = (await start(1,2)).uploadId;
    await call('POST','/shelf/upload/'+wrong+'/part',{seq:0,text:'abc'},413);
    await call('DELETE','/shelf/books/'+book.id);
    await call('GET',read,undefined,404);
    // Expiry uses an injected clock rather than sleeping half an hour.
    let clock = 1000;
    const directDir = path.join(dir,'direct');
    const readJson = async (f,d) => { try { return JSON.parse(await fs.readFile(f,'utf8')); } catch(e) { if(e.code==='ENOENT')return d; throw e; } };
    const writeJson = async (f,d) => { await fs.mkdir(path.dirname(f),{recursive:true}); await fs.writeFile(f,JSON.stringify(d)); };
    const shelf = createShelf({DATA:directDir,readJson,writeJson,withLock:(_,fn)=>fn(),now:()=>clock});
    const url = p => new URL(p,'http://x');
    const expired = await shelf.route('POST',url('/shelf/upload/start'),{parts:1,chars:1});
    clock += TTL; await shelf.cleanup();
    await assert.rejects(fs.stat(path.join(directDir,'shelf','uploads',expired.uploadId)),{code:'ENOENT'});
    await assert.rejects(shelf.route('POST',url('/shelf/upload/'+expired.uploadId+'/part'),{seq:0,text:'x'}),{status:404});
    // Test the aggregate quota without writing a real 300 MB fixture.
    await writeJson(path.join(directDir,'shelf','index.json'),[{id:'b_'+'0'.repeat(24),bytes:300*1024*1024}]);
    const quota = await shelf.route('POST',url('/shelf/upload/start'),{parts:1,chars:1});
    await shelf.route('POST',url('/shelf/upload/'+quota.uploadId+'/part'),{seq:0,text:'x'});
    await assert.rejects(shelf.route('POST',url('/shelf/upload/'+quota.uploadId+'/finish'),{title:'quota'}),{status:413});
    console.log('shelf: ok');
  } finally { await new Promise(resolve=>server.close(resolve)); await fs.rm(dir,{recursive:true,force:true}); }
})().catch(e=>{console.error(e);process.exitCode=1;});
