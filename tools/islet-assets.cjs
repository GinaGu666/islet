// Register after the test's catch-all route so only local static files bypass it.
const path = require('node:path');
module.exports = async function serveAssets(page, base) {
  await page.route(url => url.href.startsWith(base) &&
    /^(?:style\.css|js\/[\w-]+\.js|assets\/[\w-]+\.(?:png|webp|svg))$/.test(url.href.slice(base.length)),
    route => route.fulfill({path: path.join(__dirname, '..', route.request().url().slice(base.length))}));
};
