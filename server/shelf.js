'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const MAX_CHARS = 3000000, MAX_PART = 1572864, MAX_TOTAL = 300 * 1024 * 1024, TTL = 30 * 60e3;
const fail = (status, message) => { throw Object.assign(new Error(message), { status }); };
const id = prefix => prefix + crypto.randomBytes(12).toString('hex');
const valid = (s, prefix) => typeof s === 'string' && new RegExp('^' + prefix + '[a-f0-9]{24}$').test(s);
const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
const field = (v, max) => typeof v === 'string' ? v.trim().slice(0, max) : '';
const kinds = ['paper', 'book', 'article', 'other'];

function createShelf({ DATA, readJson, writeJson, withLock, now = Date.now }) {
  const root = path.join(DATA, 'shelf'), books = path.join(root, 'books'), uploads = path.join(root, 'uploads');
  const indexFile = path.join(root, 'index.json'), asksFile = path.join(root, 'asks.json');
  const lock = fn => withLock('shelf:shared', fn);
  const index = () => readJson(indexFile, []), asks = () => readJson(asksFile, []);
  const bookFile = b => path.join(books, b + '.txt'), uploadDir = u => path.join(uploads, u);
  async function atomicText(file, text) {
    await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = file + '.' + id('tmp_');
    try { await fs.writeFile(tmp, text, { mode: 0o600 }); await fs.rename(tmp, file); }
    finally { await fs.rm(tmp, { force: true }); }
  }
  async function cleanupUnlocked() {
    const entries = await fs.readdir(uploads, { withFileTypes: true }).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    let active = 0;
    const liveBooks = new Set((await index()).map(b => b.id));
    for (const e of entries) {
      if (!e.isDirectory() || !valid(e.name, 'u_')) continue;
      const dir = uploadDir(e.name), m = await readJson(path.join(dir, 'meta.json'), null);
      if (!m || now() - m.createdAt >= TTL) {
        if (m && valid(m.bookId, 'b_') && !liveBooks.has(m.bookId)) await fs.rm(bookFile(m.bookId), { force: true });
        await fs.rm(dir, { recursive: true, force: true });
      }
      else if (!m.finished) active++;
    }
    return active;
  }
  const cleanup = () => lock(cleanupUnlocked);
  async function uploadMeta(u) {
    if (!valid(u, 'u_')) fail(404, '上传不存在');
    const m = await readJson(path.join(uploadDir(u), 'meta.json'), null);
    if (!m || now() - m.createdAt >= TTL) fail(404, '上传不存在或已过期，请重新上传');
    return m;
  }
  function metadata(body, old = {}) {
    const out = {};
    for (const [k, max] of Object.entries({ title: 300, author: 300, year: 30, doi: 300, note: 2000 }))
      out[k] = Object.hasOwn(body, k) ? field(body[k], max) : (old[k] || '');
    if (!out.title) fail(400, '请填写书名');
    out.kind = Object.hasOwn(body, 'kind') ? body.kind : (old.kind || 'other');
    if (!kinds.includes(out.kind)) fail(400, '类型不对');
    return out;
  }
  function getBook(list, bid) {
    const b = valid(bid, 'b_') && list.find(x => x.id === bid);
    if (!b) fail(404, '书不存在');
    return b;
  }
  // Recover if interrupted between the two atomic JSON writes.
  async function reconcile(list, rows) {
    let changed = false;
    for (const a of rows) {
      const b = list.find(x => x.askId === a.id);
      if (b && a.status === 'open') { Object.assign(a, { status: 'done', doneAt: b.addedAt, bookId: b.id }); changed = true; }
    }
    if (changed) await writeJson(asksFile, rows);
    return rows;
  }
  async function route(method, url, body = {}) {
    return lock(async () => {
      const p = url.pathname.split('/').filter(Boolean);
      if (p[0] !== 'shelf') fail(404, '找不到');
      if (!body || typeof body !== 'object' || Array.isArray(body)) fail(400, '格式不对');
      if (p.length === 1 && method === 'GET') {
        const list = await index();
        return { books: list, asks: await reconcile(list, await asks()) };
      }
      if (p[1] === 'upload' && method === 'POST') {
        if (p.length === 3 && p[2] === 'start') {
          if (!integer(body.parts, 1, 128) || !integer(body.chars, 1, MAX_CHARS)) fail(400, '段数或字数超出上限');
          if (await cleanupUnlocked() >= 8) fail(429, '正在上传的书太多，请稍后重试');
          const uploadId = id('u_');
          await writeJson(path.join(uploadDir(uploadId), 'meta.json'), { parts: body.parts, chars: body.chars, createdAt: now(), received: {} });
          return { uploadId };
        }
        if (p.length !== 4) fail(404, '找不到');
        const u = p[2], m = await uploadMeta(u), dir = uploadDir(u), metaFile = path.join(dir, 'meta.json');
        if (p[3] === 'part') {
          if (m.finished || m.bookId) fail(409, '上传已进入提交阶段');
          if (!integer(body.seq, 0, m.parts - 1) || typeof body.text !== 'string' || !body.text.length) fail(400, '分段格式不对');
          if (Buffer.byteLength(body.text) > MAX_PART) fail(413, '分段太大');
          if (Buffer.from(body.text).toString('utf8') !== body.text) fail(400, '分段切断了字符');
          const key = String(body.seq);
          const total = Object.entries(m.received).reduce((n, [k, v]) => n + (k === key ? 0 : v), body.text.length);
          if (total > m.chars || total > MAX_CHARS) fail(413, '正文超出声明字数');
          await atomicText(path.join(dir, key + '.txt'), body.text);
          m.received[key] = body.text.length; await writeJson(metaFile, m);
          return { ok: true, received: Object.keys(m.received).length };
        }
        if (p[3] === 'finish') {
          const list = await index(), rows = await reconcile(list, await asks());
          const existing = list.find(b => b.id === m.bookId);
          if (existing) {
            if (!m.finished) { m.finished = true; await writeJson(metaFile, m); }
            return { book: existing };
          }
          if (m.finished) fail(409, '书已下架');
          const meta = metadata(body), chunks = [];
          for (let i = 0; i < m.parts; i++) {
            if (!Object.hasOwn(m.received, i)) fail(409, '还有分段没上传');
            const t = await fs.readFile(path.join(dir, i + '.txt'), 'utf8');
            if (t.length !== m.received[i]) fail(409, '分段长度不一致，请重新上传');
            chunks.push(t);
          }
          const text = chunks.join('');
          if (text.length !== m.chars || text.length > MAX_CHARS || !text.trim()) fail(400, '正文长度不对或没有文字');
          const bytes = Buffer.byteLength(text);
          if (list.reduce((n, b) => n + b.bytes, 0) + bytes > MAX_TOTAL) fail(413, '书架已满（300 MB）');
          const askId = body.askId || null;
          if (askId && !rows.some(a => a.id === askId && a.status === 'open')) fail(409, '这张帮帮条已处理或不存在');
          const sections = Array.isArray(body.sections) ? body.sections.slice(0, 500).filter(s => s && integer(s.start, 0, text.length - 1) && field(s.title, 200)).map(s => ({ title: field(s.title, 200), start: s.start })).sort((a, b) => a.start - b.start) : [];
          const b = { id: m.bookId || ('b_' + u.slice(2)), ...meta, chars: text.length, bytes, truncated: body.truncated === true, sections, addedAt: now(), askId };
          m.bookId = b.id; await writeJson(metaFile, m);
          await atomicText(bookFile(b.id), text);
          try { await writeJson(indexFile, [...list, b]); }
          catch (e) { await fs.rm(bookFile(b.id), { force: true }).catch(() => {}); throw e; }
          await reconcile([...list, b], rows);
          m.finished = true; await writeJson(metaFile, m);
          for (let i = 0; i < m.parts; i++) await fs.rm(path.join(dir, i + '.txt'), { force: true }).catch(() => {});
          return { book: b };
        }
      }
      if (p[1] === 'books' && p.length >= 3) {
        const list = await index(), b = getBook(list, p[2]);
        if (p.length === 3 && method === 'PATCH') {
          Object.assign(b, metadata(body, b)); await writeJson(indexFile, list); return { book: b };
        }
        if (p.length === 3 && method === 'DELETE') {
          await reconcile(list, await asks());
          // Seal the receipt before removing a committed book, including interrupted finishes.
          const receipt = path.join(uploadDir('u_' + b.id.slice(2)), 'meta.json');
          const m = await readJson(receipt, null);
          if (m && m.bookId === b.id && !m.finished) { m.finished = true; await writeJson(receipt, m); }
          await writeJson(indexFile, list.filter(x => x.id !== b.id));
          await fs.rm(bookFile(b.id), { force: true }); return { ok: true };
        }
        if (p.length === 4 && p[3] === 'read' && method === 'GET') {
          const start = Number(url.searchParams.get('start') ?? 0), len = Number(url.searchParams.get('len') ?? 6000);
          if (!integer(start, 0, Number.MAX_SAFE_INTEGER) || !integer(len, 1, Number.MAX_SAFE_INTEGER)) fail(400, '阅读位置或长度不对');
          const full = await fs.readFile(bookFile(b.id), 'utf8'), at = Math.min(start, full.length), end = Math.min(at + Math.min(len, 6000), full.length);
          return { bookId: b.id, title: b.title, start: at, text: full.slice(at, end), next: end < full.length ? end : null, chars: full.length };
        }
      }
      if (p.length === 2 && p[1] === 'search' && method === 'GET') {
        const q = field(url.searchParams.get('q'), 200);
        if (!q) fail(400, '请输入关键词');
        const bid = url.searchParams.get('bookId'), inText = url.searchParams.get('text') === '1' || !!bid;
        const list = await index(), scope = bid ? [getBook(list, bid)] : list, hits = [];
        const pattern = new RegExp(q.replace(/[-/\\^$*+?.()|[\]{}]/g, '\\$&'), 'giu');
        for (const b of scope) {
          if ([b.title, b.author, b.note].some(v => v.toLowerCase().includes(q.toLowerCase()))) hits.push({ bookId: b.id, title: b.title, author: b.author });
          if (inText) {
            const full = await fs.readFile(bookFile(b.id), 'utf8');
            for (const match of full.matchAll(pattern)) {
              const at = match.index;
              hits.push({ bookId: b.id, title: b.title, start: at, snippet: full.slice(Math.max(0, at - 45), at + match[0].length + 45) });
              if (hits.length >= 50) break;
            }
          }
          if (hits.length >= 50) break;
        }
        return { hits: hits.slice(0, 50) };
      }
      if (p[1] === 'asks') {
        const list = await index(), rows = await reconcile(list, await asks());
        if (p.length === 2 && method === 'POST') {
          const from = field(body.from, 64), what = field(body.what, 500);
          if (!/^[A-Za-z0-9_-]{1,64}$/.test(from) || !what) fail(400, '缺少角色或想找的资料');
          if (rows.filter(a => a.from === from && a.status === 'open').length >= 10) fail(429, '已有 10 张未完成的帮帮条');
          const a = { id: id('a_'), from, fromName: field(body.fromName, 60), what, doi: field(body.doi, 300), url: field(body.url, 2000), why: field(body.why, 1000), status: 'open', createdAt: now(), doneAt: null, bookId: null };
          await writeJson(asksFile, [...rows, a]); return { ask: a };
        }
        if (p.length === 3 && method === 'PATCH') {
          const a = rows.find(x => x.id === p[2]);
          if (!a) fail(404, '帮帮条不存在');
          if (a.status !== 'open' || !['done', 'dropped'].includes(body.status)) fail(409, '状态不能这样修改');
          const bookId = body.bookId ? getBook(list, body.bookId).id : null;
          Object.assign(a, { status: body.status, reason: field(body.reason, 1000), doneAt: now(), bookId: body.status === 'done' ? bookId : null });
          await writeJson(asksFile, rows); return { ask: a };
        }
      }
      fail(404, '找不到');
    });
  }
  return { route, cleanup };
}
module.exports = { createShelf, MAX_CHARS, MAX_PART, MAX_TOTAL, TTL };
