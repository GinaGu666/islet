// 田的记忆回归测试。只用临时浏览器和模拟响应。
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const path = require('node:path');

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH || undefined });
  try {
    const page = await browser.newPage({ viewport: { width: 400, height: 800 } });
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    await page.route(/^https?:/, route => route.abort());
    await page.goto(pathToFileURL(path.resolve(__dirname, '../field/index.html')).href);
    await page.waitForFunction(() => S.cur);
    const result = await page.evaluate(async () => {
      const parsed = parseCards('那天：下雨了。[事实]甲。【偏好】乙。\r\n甲[事实]丙[约定]\nNONE');
      const bad = { id: 'old', created: 1000, from: 'old', day: '2020-01-01', auto: 1, tag: '', text: '[事实]甲。[偏好]乙。' };
      const manual = { id: 'manual', created: 2000, auto: 0, text: '[事件]手写' };
      S.cards = [manual, bad];
      await putMany('cards', S.cards);
      signsTab = 'cards';
      openSheet('signs');
      const button = document.body.innerText.includes('把粘在一起的卡拆开');
      window.confirm = () => true;
      let backup;
      download = (_, json) => { backup = JSON.parse(json); };
      await fixCards();
      const saved = (await snapshot()).cards;
      const text = '甲'.repeat(50000) + '末尾';
      const msgs = parseOld({ app: 'field-import', messages: [{ role: 'user', content: text, ts: 1000 }] })[0].msgs;
      const chunks = oldChunks(msgs);
      const calls = [];
      stream = async (payload, signal, reason, emit) => {
        calls.push(payload.messages[1].content);
        emit(['那天：上午\n出发[事件]', '那天：下午\n到达[事件]', '那天：走完一天'][calls.length - 1]);
        return 'stop';
      };
      ls.set('field_key', 'mock');
      S.archive = msgs;
      S.days = [{ day: msgs[0].day, done: false }];
      const estimate = oldEstimate();
      await runOld();
      return { parsed, button, backup: backup.cards.length, saved, estimate,
        chunks: chunks.length, tail: calls[1]?.includes('末尾'), merged: calls[2]?.includes('上午') && calls[2]?.includes('下午'),
        line: S.days[0].line, count: S.cards.length };
    });
    assert.equal(result.parsed.day, '下雨了。');
    assert.deepEqual(result.parsed.cards.map(c => c.tag), ['事实', '偏好', '约定']);
    assert.ok(result.button);
    assert.equal(result.backup, 2);
    assert.equal(result.saved.length, 3);
    assert.equal(result.saved.find(c => c.id === 'manual').text, '[事件]手写');
    assert.equal(result.saved.filter(c => c.fixed === 'old' && c.day === '2020-01-01' && c.from === 'old').length, 2);
    assert.ok(result.estimate.usd > 0.04);
    assert.equal(result.chunks, 2);
    assert.ok(result.tail && result.merged);
    assert.equal(result.line, '走完一天');
    assert.equal(result.count, 5);
    assert.deepEqual(errors, []);
    console.log('field memory: ok');
  } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
