(() => {
  'use strict';
  /* EPUB is a ZIP container. Read its central directory, then inflate only the
   * manifest/spine documents we need. No new library, no external requests. */
  const EPUB_FILE_LIMIT = 100 * 1024 * 1024, EPUB_ENTRY_LIMIT = 12 * 1024 * 1024, EPUB_TOTAL_LIMIT = 80 * 1024 * 1024;
  function epubZipIndex(bytes, decode) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = i => view.getUint16(i, true), u32 = i => view.getUint32(i, true);
    const invalid = () => { throw new Error('EPUB 压缩包结构无效或不完整'); };
    let end = -1;
    for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
      if (u32(i) === 0x06054b50 && i + 22 + u16(i + 20) === bytes.length) { end = i; break; }
    }
    if (end < 0) invalid();
    const count = u16(end + 10), size = u32(end + 12), start = u32(end + 16);
    if (u16(end + 4) || u16(end + 6) || u16(end + 8) !== count || count === 65535 || count > 20000 || start + size > end) invalid();
    const entries = new Map(); let at = start;
    for (let n = 0; n < count; n++) {
      if (at + 46 > start + size || u32(at) !== 0x02014b50) invalid();
      const flags = u16(at + 8), method = u16(at + 10), crc = u32(at + 16), packed = u32(at + 20), length = u32(at + 24);
      const nameLen = u16(at + 28), extra = u16(at + 30), comment = u16(at + 32), offset = u32(at + 42);
      const next = at + 46 + nameLen + extra + comment;
      if (next > start + size || u16(at + 34) || [packed,length,offset].includes(0xffffffff) || offset + 30 > start || u32(offset) !== 0x04034b50) invalid();
      const name = decode(bytes.subarray(at + 46, at + 46 + nameLen));
      if (!name || name.startsWith('/') || name.includes('\\') || name.includes('\0') || name.split('/').includes('..') || entries.has(name)) invalid();
      const localNameLen = u16(offset + 26), localExtra = u16(offset + 28);
      const dataAt = offset + 30 + localNameLen + localExtra;
      if (dataAt + packed > start || u16(offset + 8) !== method || u16(offset + 6) !== flags || decode(bytes.subarray(offset + 30, offset + 30 + localNameLen)) !== name) invalid();
      entries.set(name, { flags, method, crc, packed, length, dataAt });
      at = next;
    }
    if (at !== start + size) invalid();
    return entries;
  }
  function epubCrc32(bytes) {
    let crc = -1;
    for (const b of bytes) { crc ^= b; for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0); }
    return (crc ^ -1) >>> 0;
  }
  function epubResolve(base, href) {
    // URI paths are relative to the package document, not the user's page.
    const raw = String(href || '').split('#')[0].split('?')[0];
    if (!raw || /^[a-z][a-z0-9+.-]*:|^\/|\\/i.test(raw)) throw new Error('EPUB 含不支持的外部或绝对路径');
    const out = base ? base.split('/').slice(0, -1) : [];
    for (const part of raw.split('/')) {
      let p; try { p = decodeURIComponent(part); } catch (_) { throw new Error('EPUB 文件路径编码无效'); }
      if (/[\/\\\u0000]/.test(p)) throw new Error('EPUB 文件路径无效');
      if (p === '..') { if (!out.length) throw new Error('EPUB 路径超出压缩包'); out.pop(); }
      else if (p && p !== '.') out.push(p);
    }
    if (!out.length) throw new Error('EPUB 路径无效');
    return out.join('/');
  }
  function epubXml(text, label) {
    // Standard external XHTML doctypes are not needed; never process entity declarations.
    if (/<!ENTITY\b|<!DOCTYPE[^>]*\[/i.test(text)) throw new Error(label + ' 含不支持的 XML 实体');
    const doc = new DOMParser().parseFromString(text.replace(/<!DOCTYPE[^>]*>/gi, ''), 'application/xml');
    if (doc.getElementsByTagName('parsererror').length || doc.getElementsByTagNameNS('*', 'parsererror').length) throw new Error(label + ' XML 格式无效');
    return doc;
  }
  const epubElements = (doc, tag) => Array.from(doc.getElementsByTagNameNS('*', tag));
  function epubChapterText(markup) {
    // A detached template is inert: embedded scripts, images and styles are never mounted.
    const template = document.createElement('template');
    template.innerHTML = markup;
    const blocks = new Set(['address','article','aside','blockquote','br','dd','div','dl','dt','figcaption','figure','footer','header','hr','li','main','nav','ol','p','pre','section','table','tbody','td','th','tr','ul','h1','h2','h3','h4','h5','h6']);
    const skip = new Set(['head','title','script','style','noscript','template','svg','math','iframe','object','embed','audio','video','link','meta','rt','rp']);
    const chunks = [], headings = []; let length = 0, pendingBreak = false, pendingSpace = false;
    const append = t => { chunks.push(t); length += t.length; };
    const newline = () => { if (length) pendingBreak = true; pendingSpace = false; };
    const flush = () => { if (pendingBreak) { append('\n\n'); pendingBreak = false; } else if (pendingSpace && length) append(' '); pendingSpace = false; };
    const add = text => {
      const t = text.replace(/[\s\u00a0]+/g,' ');
      if (!t.trim()) { if (!pendingBreak && length) pendingSpace = true; return; }
      if (t.startsWith(' ')) pendingSpace = true;
      flush(); append(t.trim());
      pendingSpace = t.endsWith(' ');
    };
    const stack = [...template.content.childNodes].reverse().map(node => ({node, exit:false}));
    while (stack.length) {
      const {node,exit} = stack.pop();
      if (node.nodeType === 3) { add(node.nodeValue || ''); continue; }
      if (node.nodeType !== 1) continue;
      const tag = node.localName.toLowerCase();
      if (skip.has(tag) || node.hasAttribute('hidden') || node.getAttribute('aria-hidden') === 'true') continue;
      if (exit) { if (blocks.has(tag)) newline(); continue; }
      if (blocks.has(tag)) newline();
      if (/^h[1-6]$/.test(tag)) {
        const label = (node.textContent || '').replace(/\s+/g,' ').trim();
        if (label) { flush(); headings.push({ title: label.slice(0,160), start: length }); }
      }
      stack.push({node,exit:true});
      for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push({node:node.childNodes[i],exit:false});
    }
    return { text: chunks.join('').trimEnd(), headings };
  }
  async function extractEpubText(f, shelf) {
    if (f.size > EPUB_FILE_LIMIT) throw new Error('EPUB 超过 100 MB，请拆分后上传');
    const bytes = new Uint8Array(await f.arrayBuffer()), utf8 = new TextDecoder('utf-8', {fatal:true});
    const entries = epubZipIndex(bytes, b => utf8.decode(b));
    let total = 0;
    async function read(name) {
      const e = entries.get(name);
      if (!e) throw new Error('EPUB 缺少必要文件：' + name.slice(0,120));
      if (e.flags & 1) throw new Error('不支持加密或 DRM 保护的 EPUB');
      if (e.length > EPUB_ENTRY_LIMIT || total + e.length > EPUB_TOTAL_LIMIT) throw new Error('EPUB 解压后的正文过大，请拆分后上传');
      const compressed = bytes.subarray(e.dataAt, e.dataAt + e.packed);
      let result;
      if (e.method === 0) result = compressed;
      else if (e.method === 8) {
        if (typeof DecompressionStream !== 'function') throw new Error('浏览器不支持 EPUB 解压，请升级浏览器');
        let inflater; try { inflater = new DecompressionStream('deflate-raw'); } catch (_) { throw new Error('浏览器不支持 EPUB 解压，请升级浏览器'); }
        const reader = new Blob([compressed]).stream().pipeThrough(inflater).getReader();
        const parts = []; let size = 0;
        try {
          while (true) {
            const {value,done} = await reader.read(); if (done) break;
            size += value.length;
            if (size > e.length || size > EPUB_ENTRY_LIMIT) throw new Error('EPUB 解压长度异常');
            parts.push(value);
          }
        } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
        result = new Uint8Array(size); let pos = 0;
        for (const p of parts) { result.set(p,pos); pos += p.length; }
      } else throw new Error('EPUB 使用了不支持的压缩方式');
      if (result.length !== e.length || epubCrc32(result) !== e.crc) throw new Error('EPUB 文件校验失败，可能已损坏');
      total += result.length;
      // EPUB XHTML and XML are normally UTF-8; honor UTF-16 BOM where present.
      return (result[0] === 0xff && result[1] === 0xfe) ? new TextDecoder('utf-16le',{fatal:true}).decode(result)
        : (result[0] === 0xfe && result[1] === 0xff) ? new TextDecoder('utf-16be',{fatal:true}).decode(result) : utf8.decode(result);
    }
    if ((await read('mimetype')).trim() !== 'application/epub+zip') throw new Error('这不是有效的 EPUB 电子书');
    const container = epubXml(await read('META-INF/container.xml'), 'EPUB 容器');
    const roots = epubElements(container,'rootfile');
    const root = roots.find(r => r.getAttribute('media-type') === 'application/oebps-package+xml') || roots[0];
    if (!root) throw new Error('EPUB 缺少书籍目录');
    const opfPath = epubResolve('',root.getAttribute('full-path')), opf = epubXml(await read(opfPath),'EPUB 书籍目录');
    const metadata = epubElements(opf,'metadata')[0], manifest = epubElements(opf,'manifest')[0], spine = epubElements(opf,'spine')[0];
    if (!manifest || !spine) throw new Error('EPUB 缺少正文清单或阅读顺序');
    shelf.title = (metadata && epubElements(metadata,'title')[0]?.textContent || '').trim().slice(0,300);
    shelf.author = (metadata ? epubElements(metadata,'creator').map(n=>n.textContent.trim()).filter(Boolean).join('、') : '').slice(0,300);
    const items = new Map(epubElements(manifest,'item').map(n=>[n.getAttribute('id'),n]));
    const order = epubElements(spine,'itemref');
    if (!order.length || order.length > 10000) throw new Error('EPUB 阅读顺序无效或章节过多');
    // Prefer real EPUB 3 navigation or EPUB 2 NCX labels for spine files.
    // Fragment-level headings are still derived from the actual extracted text.
    const toc = new Map();
    const remember = (base, href, title) => {
      try {
        const path = epubResolve(base, href), label = String(title || '').replace(/\s+/g,' ').trim().slice(0,160);
        if (label && !toc.has(path)) toc.set(path,label);
      } catch (_) {} // Optional links may lead outside the book.
    };
    try {
      const nav = [...items.values()].find(n => (n.getAttribute('properties') || '').split(/\s+/).includes('nav'));
      if (nav) {
        const path = epubResolve(opfPath,nav.getAttribute('href'));
        const doc = epubXml(await read(path),'EPUB 导航');
        const list = epubElements(doc,'nav').find(n => (n.getAttributeNS('http://www.idpf.org/2007/ops','type') || n.getAttribute('epub:type') || '').split(/\s+/).includes('toc'));
        if (list) for (const n of epubElements(list,'a')) remember(path,n.getAttribute('href'),n.textContent);
      }
      const ncx = items.get(spine.getAttribute('toc')) || [...items.values()].find(n => n.getAttribute('media-type') === 'application/x-dtbncx+xml');
      if (ncx) {
        const path = epubResolve(opfPath,ncx.getAttribute('href')), doc = epubXml(await read(path),'EPUB NCX 目录');
        for (const p of epubElements(doc,'navPoint')) {
          const label = Array.from(p.children).find(n => n.localName === 'navLabel');
          const content = Array.from(p.children).find(n => n.localName === 'content');
          if (label && content) remember(path,content.getAttribute('src'),label.textContent);
        }
      }
    } catch (_) {} // A missing or malformed optional TOC does not prevent reading the spine.
    const encrypted = new Set();
    if (entries.has('META-INF/encryption.xml')) {
      const enc = epubXml(await read('META-INF/encryption.xml'),'EPUB 加密清单');
      for (const n of epubElements(enc,'CipherReference')) encrypted.add(epubResolve('',n.getAttribute('URI')));
    }
    let out = '', readCount = 0;
    for (const ref of order) {
      const item = items.get(ref.getAttribute('idref'));
      if (!item) throw new Error('EPUB 阅读顺序引用了缺失文件');
      const type = item.getAttribute('media-type');
      if (!['application/xhtml+xml','text/html'].includes(type)) {
        if (ref.getAttribute('linear') !== 'no') throw new Error('EPUB 含无法提取的正文格式：' + type);
        continue;
      }
      const path = epubResolve(opfPath,item.getAttribute('href'));
      if (encrypted.has(path)) throw new Error('不支持 DRM 保护的 EPUB 正文');
      const chapter = epubChapterText(await read(path));
      if (chapter.text.trim()) {
        if (out) out += '\n\n';
        const start = out.length;
        const label = toc.get(path);
        const heads = chapter.headings.slice();
        if (!heads.length) heads.push({title:label || '第 ' + (readCount+1) + ' 部分',start:0});
        else if (label && heads[0].start === 0) heads[0] = {title:label,start:0};
        else if (label && heads[0].start > 0 && heads[0].title !== label) heads.unshift({title:label,start:0});
        for (const h of heads) if (shelf.sections.length < 500 && start+h.start < 3000000 && h.start < chapter.text.length) shelf.sections.push({title:h.title,start:start+h.start});
        out += chapter.text;
      }
      readCount++;
      if (shelf.progress) shelf.progress(readCount,order.length);
      if (out.length >= 3000000) { shelf.truncated = out.length > 3000000 || readCount < order.length; break; }
    }
    if (!out.trim()) throw new Error('EPUB 没有可提取的文字（可能是图片版）');
    return out;
  }

  window.extractEpubText = extractEpubText;
})();
