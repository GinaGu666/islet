// No dependencies or credentials: the paper tools (Europe PMC search / full text, OpenAlex open copies) against a local stub.
// node tools/test_reading_papers.cjs
const assert = require('node:assert/strict');
const http = require('node:http');

(async () => {
  const seen = [];
  const attempts = new Map();
  const stub = http.createServer((req, res) => {
    seen.push(req.url);
    const u = new URL(req.url, 'http://x');
    const count = (attempts.get(req.url) || 0) + 1;
    attempts.set(req.url, count);
    if (u.pathname === '/oa/works') {
      if (u.searchParams.get('search') === 'offline') { res.writeHead(503); return res.end(); }
      assert.equal(u.searchParams.get('filter'), 'is_oa:true');
      assert.equal(u.searchParams.get('api_key'), 'private-key');
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ results: [{ title: 'example', open_access: { is_oa: true },
        ids: { pmcid: 'PMC5555555' }, doi: 'https://doi.org/10.1111/test',
        abstract_inverted_index: { works: [1], It: [0] } }, { open_access: { is_oa: false } }] }));
    }
    if (u.pathname.startsWith('/epmc/PMC555')) { res.writeHead(503, { 'Retry-After': '120' }); return res.end(); }
    if (u.pathname === '/bio/PMC5555555/unicode') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify([{ documents: [{ id: '5555555', passages: [
        { text: 'Example', infons: { section_type: 'TITLE' } },
        { text: 'a'.repeat(6100), infons: { section_type: 'INTRO', type: 'paragraph' } },
        { text: 'secret references', infons: { section_type: 'REF' } },
      ] }] }]));
    }
    if (u.pathname === '/epmc/search') {
      assert.equal(req.headers.accept, 'application/json');
      const query = u.searchParams.get('query');
      if (query.includes('private-search')) { res.writeHead(503, { 'Retry-After': '10' }); return res.end(); }
      if (query.includes('offline')) { res.writeHead(503, { 'Retry-After': new Date(Date.now()+120000).toUTCString() }); return res.end(); }
      if (query.includes('temporary') && count < 3) { res.writeHead(503); return res.end(); }
      if (query === 'closed') {
        res.setHeader('Content-Type', 'application/json');
        return res.end(JSON.stringify({ resultList: { result: [{ pmcid: 'PMC9999999', isOpenAccess: 'N' }] } }));
      }
      if (query === 'invalid') { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>Error</html>'); }
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ resultList: { result: [{ title: 'Orbitofrontal neurons and reward', authorString: 'Rolls ET, Thorpe SJ', pubYear: '1996', journalInfo: { journal: { title: 'J Neurophysiol' } }, doi: '10.1152/jn.1996.75.5.1970', pmcid: 'PMC1234567', isOpenAccess: 'Y', abstractText: '<i>Single</i> neurons in the OFC responded to taste.' }] } }));
    }
    if (u.pathname === '/epmc/PMC1234567/fullTextXML') {
      assert.equal(req.headers.accept, 'application/xml, text/xml');
      res.setHeader('Content-Type', 'application/xml');
      return res.end('<article><front><article-title>OFC</article-title></front><body><sec><p>Neurons fired to the sight of food.</p></sec></body><back><ref-list><ref>Some reference 1999</ref></ref-list></back></article>');
    }
    if (u.pathname === '/epmc/PMC9999999/fullTextXML') { res.writeHead(404); return res.end(); }
    if (u.pathname === '/epmc/PMC9999998/fullTextXML') { res.writeHead(403); return res.end(); }
    if (u.pathname === '/epmc/PMC9999997/fullTextXML') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      return res.end('<article><front><abstract>Abstract only.</abstract></front></article>');
    }
    if (u.pathname === '/epmc/PMC9999996/fullTextXML') {
      res.writeHead(200, { 'Content-Type': 'application/xml' });
      res.write('<article>'); // Stall after headers to verify the deadline covers the body too.
      return;
    }
    if (u.pathname === '/epmc/PMC9999995/fullTextXML') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      return res.end('<html><title>Access denied</title></html>');
    }
    if (u.pathname === '/epmc/PMC9999994/fullTextXML') return req.socket.destroy();
    if (u.pathname === '/epmc/PMC9999993/fullTextXML') { res.writeHead(429, { 'Retry-After': '120' }); return res.end(); }
    if (u.pathname === '/oa/works/doi:10.1111/copy') {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ ids: { pmcid: 'PMC5555556' }, open_access: { is_oa: true, oa_url: 'https://repo.example/free' } }));
    }
    if (u.pathname.startsWith('/oa/works/doi:10.1152/')) {
      res.setHeader('Content-Type', 'application/json');
      return res.end(JSON.stringify({ title: 'Orbitofrontal neurons', publication_year: 1996, ids: { pmcid: 'https://www.ncbi.nlm.nih.gov/pmc/articles/1234567' }, open_access: { is_oa: true, oa_url: 'https://repo.example/ofc' }, locations: [{ is_oa: true, landing_page_url: 'https://repo.example/ofc', pdf_url: 'https://repo.example/ofc.pdf', version: 'acceptedVersion', source: { display_name: 'Repo' } }, { is_oa: false, landing_page_url: 'https://journal.example/paywalled' }] }));
    }
    res.writeHead(404); res.end();
  });
  await new Promise(r => stub.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + stub.address().port;
  Object.assign(process.env, { READ_ALLOW_LOCAL: '1', EUROPEPMC_BASE: base + '/epmc', OPENALEX_BASE: base + '/oa', BIOC_BASE: base + '/bio', OPENALEX_KEY: 'private-key' });
  const waits = [], logs = [];
  const timers = require('node:timers/promises'), sleep = timers.setTimeout;
  timers.setTimeout = async ms => { waits.push(ms); };
  const info = console.info;
  console.info = (...args) => logs.push(args.join(' '));
  const { runTool, TOOLS } = require('../server/reading-tools.js');

  timers.setTimeout = sleep;
  assert.deepEqual(TOOLS.map(t => t.function.name).slice(2, 5), ['paper_search', 'paper_fulltext', 'find_open_copy']);

  const s = await runTool('paper_search', JSON.stringify({ query: 'orbitofrontal single neuron' }));
  assert.equal(s.hits[0].pmcid, 'PMC1234567');
  assert.equal(s.hits[0].open, true);
  assert.equal(s.hits[0].journal, 'J Neurophysiol');
  assert.match(s.hits[0].abstract, /^Single neurons/);
  assert.match(decodeURIComponent(seen[0]), /OPEN_ACCESS:y/, 'open-only by default');
  const closed = await runTool('paper_search', JSON.stringify({ query: 'closed', open_only: false }));
  assert(!/OPEN_ACCESS/.test(decodeURIComponent(seen[1])), 'open_only=false searches everything');
  assert.equal(closed.hits[0].pmcid, 'PMC9999999');
  assert.equal(closed.hits[0].open, false);
  assert.equal((await runTool('paper_search', '{"query":"invalid","open_only":false}')).code, 'invalid_response');
  assert.equal((await runTool('paper_search', '{"query":"temporary"}')).hits.length, 1);
  assert.equal([...attempts].find(([url]) => url.includes('temporary'))[1], 3);

  const f = await runTool('paper_fulltext', JSON.stringify({ pmcid: 'pmc1234567' }));
  assert.match(f.text, /Neurons fired to the sight of food/);
  assert(!/Some reference/.test(f.text), 'reference list dropped');
  assert.equal(f.url, 'https://europepmc.org/article/PMC/PMC1234567');
  for (const url of [
    'https://pmc.ncbi.nlm.nih.gov/articles/PMC1234567/?source=pubmed',
    'https://www.ncbi.nlm.nih.gov/pmc/articles/PMC1234567/',
    'https://europepmc.org/article/PMC/PMC1234567',
  ]) {
    const result = await runTool('fetch_page', JSON.stringify({ url, start: 4 }));
    assert.equal(result.text, f.text.slice(4));
    assert.equal(result.title, 'OFC');
    assert.equal(seen.at(-1), '/epmc/PMC1234567/fullTextXML');
  }
  const fulltext = pmcid => runTool('paper_fulltext', JSON.stringify({ pmcid }));
  for (const [id, code] of [
    ['PMC9999999', 'no_fulltext'], ['PMC9999998', 'rejected'], ['PMC9999997', 'no_fulltext'],
    ['PMC9999995', 'rejected'], ['PMC9999993', 'rate_limited'],
  ]) {
    assert.equal((await fulltext(id)).code, code);
    assert.equal(attempts.get(`/epmc/${id}/fullTextXML`), 1, code);
  }
  const realTimeout = AbortSignal.timeout;
  const signalDurations = [];
  AbortSignal.timeout = ms => { signalDurations.push(ms); return realTimeout(80); };
  try {
    const stalled = await fulltext('PMC9999996');
    assert.equal(stalled.code, 'timeout');
    assert.match(stalled.error, /暂时无法判断有没有全文.*重试 2 次/);
    assert.equal(attempts.get('/epmc/PMC9999996/fullTextXML'), 3);
    assert.deepEqual(signalDurations, [30000, 30000, 30000, 12000]);
  } finally { AbortSignal.timeout = realTimeout; }
  assert.equal((await fulltext('PMC9999994')).code, 'network');
  assert.equal(attempts.get('/epmc/PMC9999994/fullTextXML'), 3);
  assert.match((await runTool('paper_fulltext', JSON.stringify({ pmcid: '12345' }))).error, /格式/);

  const o = await runTool('find_open_copy', JSON.stringify({ doi: 'https://doi.org/10.1152/jn.1996.75.5.1970' }));
  assert.equal(o.free, true);
  assert.equal(o.pmcid, 'PMC1234567');
  assert.equal(o.copies.length, 1, 'only open locations');
  assert.equal(o.copies[0].url, 'https://repo.example/ofc');
  assert.match((await runTool('find_open_copy', JSON.stringify({ doi: '10.9999/nope' }))).error, /没有这篇/);
  assert.match((await runTool('find_open_copy', JSON.stringify({ doi: 'abc' }))).error, /格式/);

  assert.deepEqual(waits.splice(0), [5000, 15000, 5000, 15000, 5000, 15000]);
  const backup = await runTool('paper_search', '{"query":"private-search"}');
  assert.equal(backup.source, 'OpenAlex');
  assert.equal(backup.hits.length, 1);
  assert.equal(backup.hits[0].abstract, 'It works');
  assert.equal(backup.hits[0].doi, '10.1111/test');
  assert.deepEqual(waits.splice(0), [10000, 15000]);
  const offline = await runTool('paper_search', '{"query":"offline"}');
  assert.equal(offline.code, 'upstream_error');
  assert.match(offline.error, /503.*OpenAlex/);
  const bio = await fulltext(backup.hits[0].pmcid);
  assert.equal(bio.source, 'BioC');
  assert.equal(bio.end, 6000);
  const next = await runTool('paper_fulltext', JSON.stringify({ pmcid: bio.pmcid, start: bio.end, source: bio.source }));
  assert.equal(next.text, 'a'.repeat(108));
  assert.equal(attempts.get('/epmc/PMC5555555/fullTextXML'), 1);
  const copy = await runTool('paper_fulltext', '{"pmcid":"PMC5555556","doi":"10.1111/copy"}');
  assert.equal(copy.code, 'upstream_error');
  assert.equal(copy.alternative.links[0].url, 'https://repo.example/free');
  assert.equal(copy.text, undefined);
  const mismatch = await runTool('paper_fulltext', '{"pmcid":"PMC5555557","doi":"10.1111/copy"}');
  assert.equal(mismatch.alternative, undefined);
  assert.deepEqual(waits, []);
  assert.match(logs.join(' '), /"endpoint":"epmc.search","attempt":3,"status":503,"ms":/);
  assert.doesNotMatch(logs.join(' '), /private-search|private-key|PMC555|10.1152|example/i);
  console.info = info;
  stub.close();
  console.log('reading papers: ok');
})().catch(e => { console.error(e); process.exit(1); });
