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
  const validCid = cid => typeof cid === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(cid);
  const marksFile = cid => path.join(DATA, 'companions', cid, 'shelf-marks.json');
  const readMarks = cid => readJson(marksFile(cid), {});
  async function ownerProgress(list) {
    const dir = path.join(DATA, 'companions');
    const ids = await fs.readdir(dir).catch(e => { if (e.code === 'ENOENT') return []; throw e; });
    const progress = Object.create(null);
    for (const cid of ids.filter(validCid)) {
      const marks = await readMarks(cid), active = {};
      for (const b of list) if (integer(marks[b.id], 0, b.chars)) active[b.id] = marks[b.id];
      if (Object.keys(active).length) {
        const snap = await readJson(path.join(dir, cid, 'snapshot.json'), null);
        progress[cid] = { name: snap && snap.name || '', marks: active };
      }
    }
    return progress;
  }
  function position(b, next) {
    return { nextStart: next, percent: Math.floor(100 * next / b.chars), segment: Math.floor(Math.min(next, b.chars - 1) / 6000) + 1, finished: next === b.chars };
  }
  async function readSegment(b, start, len) {
    if (!integer(start, 0, Number.MAX_SAFE_INTEGER) || !integer(len, 1, Number.MAX_SAFE_INTEGER)) fail(400, '阅读位置或长度不对');
    const full = await fs.readFile(bookFile(b.id), 'utf8');
    let at = Math.min(start, full.length), end = Math.min(at + Math.min(len, 6000), full.length);
    // Never return half of a surrogate pair. A user-supplied offset inside a pair starts after it.
    if (at > 0 && /[\uDC00-\uDFFF]/.test(full[at]) && /[\uD800-\uDBFF]/.test(full[at-1])) at++;
    if (end < full.length && end > at && /[\uD800-\uDBFF]/.test(full[end-1]) && /[\uDC00-\uDFFF]/.test(full[end])) end--;
    if (end < at) end = at;
    // A one-unit request cannot fit a non-BMP character; give an explicit error, never a stuck cursor.
    if (at < full.length && end === at) fail(400, '长度太短，不能切开一个字符，请增大 len');
    const finished = end === full.length;
    return { bookId: b.id, title: b.title, start: at, text: full.slice(at, end), next: finished ? null : end, chars: full.length, finished,
      ...(at === full.length ? { message: '已到书末，没有更多正文；如需重读，请指定 start 或 chapter。' } : finished ? { message: '这是最后一段，已到书末。' } : {}) };
  }
  // Model-facing API: identity comes from the caller, not model arguments. Never dispatch owner writes.
  async function runTool(name, args, { cid, fromName } = {}) {
    if (!validCid(cid)) fail(400, '角色不对');
    if (!args || typeof args !== 'object' || Array.isArray(args)) fail(400, '参数不对');
    if (name === 'shelf_search') {
      const q = field(args.q, 200);
      if (!q) fail(400, '请输入关键词');
      const u = new URL('http://x/shelf/search');
      u.searchParams.set('q', q);
      if (args.bookId != null) u.searchParams.set('bookId', String(args.bookId));
      if (args.text === true) u.searchParams.set('text', '1');
      return route('GET', u);
    }
    if (name === 'shelf_ask') {
      if (!field(args.why, 1000)) fail(400, '请简单说明为什么想读');
      const r = await route('POST', new URL('http://x/shelf/asks'), { from: cid, fromName, what: args.what, doi: args.doi, url: args.url, why: args.why });
      return { ask: r.ask, ...(r.existing ? { existing: true } : {}) };
    }
    return lock(async () => {
      const list = await index();
      if (name === 'board_read' || name === 'board_post') {
        const file = path.join(root, 'board.json'), rateFile = path.join(root, 'board-rate.json');
        const rows = await readJson(file, []);
        if (name === 'board_read') {
          const offset = args.offset ?? 0;
          if (!integer(offset, 0, Number.MAX_SAFE_INTEGER)) fail(400, '分页位置不对');
          let scope = rows;
          if (args.thread != null) {
            if (!valid(args.thread, 'p_') || !rows.some(p => p.id === args.thread)) fail(404, '帖子不存在或已被清理');
            const ids = new Set([args.thread]);
            // Follow nested replies, not just direct children. The stored list is oldest first.
            for (const p of rows) if (ids.has(p.replyTo)) ids.add(p.id);
            scope = scope.filter(p => ids.has(p.id));
          }
          if (args.bookId != null) {
            if (!valid(args.bookId, 'b_')) fail(400, '书籍编号不对');
            scope = scope.filter(p => p.bookId === args.bookId);
          }
          const posts = scope.slice().reverse().slice(offset, offset + 20).map(p => ({
            id: p.id, fromName: p.fromName, text: p.text, replyTo: p.replyTo, bookId: p.bookId,
            bookTitle: p.bookId ? (list.find(b => b.id === p.bookId) || {}).title || null : null, at: p.at,
          }));
          return { posts, nextOffset: offset + 20 < scope.length ? offset + 20 : null };
        }
        const text = typeof args.text === 'string' ? args.text.trim() : '';
        if (!text || text.length > 800) fail(400, '留言须为 1–800 字');
        if (args.replyTo != null && (!valid(args.replyTo, 'p_') || !rows.some(p => p.id === args.replyTo))) fail(404, '回复的帖子不存在');
        if (args.bookId != null) getBook(list, args.bookId);
        const at = now(), d = new Date(at), day = [d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-');
        // Separate daily counter survives trimming old posts; reserve before writing the post.
        const saved = await readJson(rateFile, null);
        const counts = Object.assign(Object.create(null), saved && saved.day === day ? saved.counts : {});
        const count = counts[cid] || 0;
        if (count >= 30) fail(429, '今天写得够多了');
        counts[cid] = count + 1;
        const post = { id: id('p_'), from: cid, fromName: field(fromName, 60) || cid, text, replyTo: args.replyTo ?? null, bookId: args.bookId ?? null, at };
        await writeJson(rateFile, { day, counts });
        await writeJson(file, [...rows, post].slice(-1000));
        return { ok: true, id: post.id };
      }
      if (name === 'shelf_list') {
        const marks = await readMarks(cid);
        const rows = (await reconcile(list, await asks())).filter(a => a.from === cid).sort((a,b) => (a.status === 'open' ? 0 : 1) - (b.status === 'open' ? 0 : 1) || b.createdAt - a.createdAt);
        const offset = args.offset ?? 0, askOffset = args.askOffset ?? 0, sectionStart = args.sectionStart ?? 0;
        if (![offset, askOffset, sectionStart].every(x => integer(x, 0, Number.MAX_SAFE_INTEGER))) fail(400, '分页位置不对');
        const scope = args.bookId != null ? [getBook(list, args.bookId)] : list;
        const books = scope.slice(offset, offset + 8).map(b => {
          const { id, title, author, kind, year, doi, note, chars, truncated, sections = [], addedAt } = b;
          const from = args.bookId != null ? sectionStart : 0, count = args.bookId != null ? 50 : 10;
          return { bookId: id, title, author, kind, year, doi, note, chars, truncated, addedAt,
            sections: sections.slice(from, from + count).map((s,i) => ({ ...s, chapter: from + i + 1 })),
            sectionCount: sections.length, nextSection: from + count < sections.length ? from + count : null,
            progress: integer(marks[id], 0, chars) ? position(b, marks[id]) : null };
        });
        return { books, nextOffset: offset + 8 < scope.length ? offset + 8 : null,
          asks: rows.slice(askOffset, askOffset + 10), nextAskOffset: askOffset + 10 < rows.length ? askOffset + 10 : null };
      }
      if (name === 'shelf_read') {
        const b = getBook(list, args.bookId);
        if (args.start != null && args.chapter != null) fail(400, 'start 和 chapter 只能选一个');
        if (args.chapter != null && !integer(args.chapter, 1, (b.sections || []).length)) fail(400, '章节号不对，先看书架目录');
        // Store the next unread start (not the maximum ever reached), so going back is intentional.
        // Use the existing companion lock as well, to serialize with memory deletion.
        return withLock(cid, async () => {
          const marks = await readMarks(cid);
          const start = args.chapter != null ? b.sections[args.chapter - 1].start : args.start ?? marks[b.id] ?? 0;
          const r = await readSegment(b, start, args.len ?? 6000);
          if (r.text.length) {
            for (const key of Object.keys(marks)) if (!list.some(book => book.id === key)) delete marks[key];
            marks[b.id] = r.next ?? r.chars;
            await writeJson(marksFile(cid), marks);
          }
          return { ...r, source: '书架：' + b.title, progress: position(b, marks[b.id] ?? 0) };
        });
      }
      fail(404, '没有这个书架工具');
    });
  }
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
        return { books: list, asks: await reconcile(list, await asks()), progress: await ownerProgress(list) };
      }
      if (p.length === 2 && p[1] === 'status' && method === 'GET') {
        const rows = await reconcile(await index(), await asks());
        return { openAsks: rows.filter(a => a.status === 'open').length };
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
          return readSegment(b, start, len);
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
          const doi = field(body.doi, 300);
          const same = rows.find(a => a.from === from && a.status === 'open' &&
            (a.what.toLowerCase() === what.toLowerCase() || (doi && a.doi && a.doi.toLowerCase() === doi.toLowerCase())));
          if (same) return { ask: same, existing: true };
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
  return { route, cleanup, runTool };
}
module.exports = { createShelf, MAX_CHARS, MAX_PART, MAX_TOTAL, TTL };
