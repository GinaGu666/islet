'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'islet-lab-'));
const socket = path.join(dir, 'worker.sock');
const servers = [];
const chart = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
let step = 0,
  topic,
  runId,
  error;
function mock(handler) {
  return http.createServer(async (req, res) => {
    let body = '';
    for await (const c of req) body += c;
    try {
      res.end(JSON.stringify(handler(JSON.parse(body))));
    } catch (e) {
      error = e;
      res.writeHead(500);
      res.end();
    }
  });
}
const worker = mock((j) => {
  if (j.list) return { datasets: ['public.csv'] };
  assert.deepEqual(j, { code: 'print(7)', dataset: 'public.csv' });
  return { ok: true, output: '7', plot: chart };
});
const or = mock((p) => {
  const result = p.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
  const last = result.at(-1);
  assert(!JSON.stringify(p).includes('personal-secret'));
  const calls = [];
  function call(name, args) {
    calls.push({
      type: 'function',
      id: step + '_' + calls.length,
      function: { name, arguments: JSON.stringify(args) },
    });
  }
  switch (++step) {
    case 1:
      assert(!p.tools.some((t) => t.function.name === 'board_post'));
      call('research_create', { title: 'Q1', body: 'private-draft' });
      break;
    case 2:
      topic = last.id;
      assert.equal(last.version, 1);
      call('research_write', { id: topic, version: 1, body: 'next draft' });
      call('research_write', { id: topic, version: 1, body: 'race' });
      call('research_read', { id: topic, version: 1 });
      call('research_search', { q: 'next' });
      break;
    case 3:
      assert.equal(result[1].version, 2);
      assert(result[2].error);
      assert.equal(result[3].body, 'private-draft');
      assert.equal(last.total, 1);
      call('research_archive', { id: topic, version: 2, archived: true });
      call('research_write', { id: topic, version: 3, body: 'bad' });
      call('research_archive', { id: topic, version: 3, archived: false });
      call('research_python', { code: 'print(7)', dataset: '../private' });
      call('research_python', { code: 'print(7)', dataset: 'public.csv' });
      break;
    case 4:
      assert(result[6].error);
      assert(result[8].error);
      assert.equal(last.output, '7');
      runId = last.runId;
      call('research_result', { runId });
      call('research_runs', {});
      call('research_list', {});
      break;
    case 5:
      assert.equal(result[10].code, 'print(7)');
      assert.equal(result[11].runs.length, 1);
      assert.equal(last.items[0].version, 4);
      call('research_share', { text: 'visible', runId });
      call('research_share', { text: 'duplicate' });
      break;
    case 6:
      assert(result[13].queued);
      assert(last.error);
      break;
    default:
      throw Error('unexpected request');
  }
  return { choices: [{ message: { content: 'not shared', tool_calls: calls } }] };
});
async function listen(s, addr = 0) {
  servers.push(s);
  if (addr) s.listen(addr);
  else s.listen(0, '127.0.0.1');
  await once(s, 'listening');
  if (!addr) return 'http://127.0.0.1:' + s.address().port;
}
(async () => {
  try {
    await listen(worker);
    const request = http.request;
    http.request = (opts, cb) =>
      opts.socketPath === socket
        ? request({ ...opts, socketPath: undefined, hostname: '127.0.0.1', port: worker.address().port }, cb)
        : request(opts, cb);
    Object.assign(process.env, {
      DATA_DIR: dir,
      ISLET_KEY: 'k'.repeat(32),
      OPENROUTER_KEY: 'test',
      OPENROUTER_URL: await listen(or),
      LAB_CID: 'alpha',
      LAB_MODEL: 'test',
      LAB_SOCKET: socket,
      LAB_DAILY_LIMIT: '1',
    });
    const base = await listen(require('../server/server').server);
    async function api(route, data) {
      const r = await fetch(base + route, {
        method: data ? 'POST' : 'GET',
        headers: { 'X-Islet-Key': process.env.ISLET_KEY },
        body: JSON.stringify(data),
      });
      return r.json();
    }
    for (const cid of ['alpha', 'beta']) {
      const dest = path.join(dir, 'companions', cid);
      fs.mkdirSync(dest, { recursive: true });
      fs.writeFileSync(
        path.join(dest, 'snapshot.json'),
        JSON.stringify({ name: cid, about: 'personal-secret', cards: [], epis: [] }),
      );
    }
    const use = (cid, action = 'start', name = 'research_visit') =>
      api('/shelf/call', { cid, name, args: { action, cid: 'alpha' } });
    assert((await use('beta')).error);
    assert((await use('alpha', 'start', 'research_read')).error);
    assert.equal((await api('/shelf/tools')).labOwner, 'alpha');
    const attempts = await Promise.all([use('alpha'), use('alpha')]);
    assert.equal(attempts.filter((x) => x.accepted).length, 1);
    for (let i = 0; i < 100 && (await use('alpha', 'status')).busy; i++)
      await new Promise((r) => setTimeout(r, 25));
    if (error) throw error;
    assert.equal(step, 6);
    assert((await use('alpha')).error);
    assert.deepEqual((await api('/notes/beta')).notes, []);
    assert.deepEqual((await api('/own/alpha')).readings, []);
    const shares = (await api('/notes/alpha')).notes;
    assert.equal(shares.length, 1);
    assert.equal(shares[0].text, 'visible');
    assert.equal(shares[0].chart, chart);
    assert(!JSON.stringify(shares).includes('draft'));
    await api('/notes/alpha/ack', { ids: [shares[0].id] });
    assert.deepEqual((await api('/notes/alpha')).notes, []);
    assert.equal(fs.readdirSync(path.join(dir, 'research', 'alpha', 'notes')).length, 4);
    console.log('private lab: ok');
  } finally {
    for (const s of servers) {
      s.close();
      s.closeAllConnections();
    }
    fs.rmSync(dir, { recursive: true, force: true });
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
