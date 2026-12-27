const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const path = require('node:path');
(async () => {
  const b = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const p = await b.newPage({ viewport: { width: 375, height: 750 } });
    const requests = [], errors = [];
    let reads = 0, keys = 'parseCards,oldChunks';
    p.on('pageerror', e => errors.push(e.message));
    await p.route('**/*', async route => {
      const req = route.request();
      if (req.url() === 'https://test.invalid/field/index.html') {
        reads++;
        return route.fulfill({ path: path.resolve(__dirname, '../field/index.html'), contentType: 'text/html' });
      }
      if (req.url() !== 'https://openrouter.ai/api/v1/chat/completions') {
        errors.push(req.url()); return route.abort();
      }
      const body = req.postDataJSON(); requests.push(body);
      const plan = body.max_tokens === 128;
      const data = { choices: [{ delta: { content: plan ? keys : '回答' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 100, completion_tokens: 20, cost: 0.01 } };
      return route.fulfill({ contentType: 'text/event-stream', headers: { 'access-control-allow-origin': '*' },
        body: 'data: ' + JSON.stringify(data) + '\n\ndata: [DONE]\n\n' });
    });
    await p.goto('https://test.invalid/field/index.html');
    await p.waitForFunction(() => S.cur);
    await p.evaluate(() => ls.set('field_key', 'fake-only'));
    const send = async text => {
      await p.fill('#input', text);
      await p.evaluate(() => onSend());
    };
    await send('之前的对话');
    assert.equal(requests.length, 1);
    assert.equal(reads, 1);
    await p.click('#read-code');
    assert.ok(await p.isVisible('#code-note'));
    await send('卡片和旧日子怎么解析？');
    assert.equal(reads, 2);
    assert.equal(requests.length, 3);
    assert.ok(!JSON.stringify(requests[1]).includes('之前的对话'));
    const extra = requests[2].messages.at(-1).content.at(-1).text;
    assert.ok(extra.includes('function parseCards(') && extra.includes('function oldChunks('));
    assert.ok(extra.length < 8200 && !extra.includes('fake-only'));
    assert.equal(await p.evaluate(() => S.msgs.at(-1).usage.cost), 0.02);
    assert.ok((await p.innerText('#log')).includes('翻过 field/index.html'));
    assert.ok(!await p.isVisible('#code-note'));
    assert.ok(!await p.evaluate(async () => JSON.stringify(await snapshot()).includes('function parseCards(')));
    await send('继续');
    assert.equal(requests.length, 4);
    assert.ok(!JSON.stringify(requests[3]).includes('function parseCards('));
    await p.click('#read-code'); await p.click('#code-note'); await send('取消后');
    assert.equal(reads, 2);
    keys = 'https://example.invalid/unknown';
    await p.click('#read-code'); await send('测试找不到');
    assert.equal(requests.length, 6);
    assert.ok(await p.evaluate(() => S.msgs.at(-1).err));
    keys = 'oldChunks';
    await p.evaluate(() => retry());
    assert.equal(requests.length, 8);
    assert.ok(requests[7].messages.at(-1).content.at(-1).text.includes('function oldChunks('));
    assert.deepEqual(errors, []);
    console.log('field read: ok');
  } finally { await b.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
