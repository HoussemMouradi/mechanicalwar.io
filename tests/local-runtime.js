const fs = require('node:fs');
const path = require('node:path');

// Use exactly the pinned runtime from the import map, without depending on CDN
// availability. The shipped static site retains its regular CDN import map.
async function localRuntime(context) {
  await context.route('https://cdn.jsdelivr.net/npm/cannon-es@0.20.0/dist/cannon-es.js', route =>
    route.fulfill({ path: path.join(path.dirname(require.resolve('cannon-es')), 'cannon-es.js'), contentType: 'text/javascript' }));
  const root = path.resolve(path.dirname(require.resolve('three')), '..');
  await context.route('https://cdn.jsdelivr.net/npm/three@0.160.0/**', route => {
    const rel = route.request().url().split('/three@0.160.0/')[1];
    return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(root, rel)) });
  });
  await context.route('**/favicon.ico', route => route.fulfill({ status: 204 }));
  // Font availability is unrelated to gameplay; system fallbacks are intentional.
  await context.route('https://fonts.googleapis.com/**', route => route.fulfill({ contentType: 'text/css', body: '' }));
}

async function enterOffice(page, { team = 1, char = 'manager', name = 'Tester' } = {}) {
  await page.goto('/');
  await page.fill('#name', name);
  await page.click(`.team-card[data-team="${team}"]`);
  await page.click(`.char-card[data-char="${char}"]`);
  // Defer GPU submission before the first frame can block the join handshake
  // on software WebGL. Simulation, networking and explicit renders still run.
  await page.locator('#play').evaluate(button => button.addEventListener('click', () => {
    const g = window.mw.game;
    g.renderNow = g.render.bind(g);
    g.render = () => {};
  }, { once: true }));
  await page.click('#play');
  await page.waitForFunction(() => window.mw.game?.ready === true, null, { timeout: 25000 });
  await page.evaluate(() => window.mw.game.setPaused(false));
}
module.exports = { localRuntime, enterOffice };
