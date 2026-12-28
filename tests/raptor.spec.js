const { test, expect } = require('@playwright/test');
const { localRuntime } = require('./local-runtime');

test('the three skins share resources, plant alternating feet and release their rigs', async ({ page }) => {
  await localRuntime(page.context());
  // Load the shipped import map in isolation from the menu and match.
  await page.route('**/index.html', async route => {
    const html = await (await route.fetch()).text();
    await route.fulfill({ contentType: 'text/html', body: html.match(/<script type="importmap">[\s\S]*?<\/script>/)[0] });
  });
  await page.goto('/index.html');
  const result = await page.evaluate(async () => {
    const { createRaptor, animateRaptor, disposeRaptor } = await import('/src/raptor.js');
    const actors = Array.from({ length: 6 }, (_, i) => createRaptor(i % 3));
    const meshes = actors.map(a => a.children.find(c => c.isSkinnedMesh));
    const geometry = new Set(meshes.map(m => m.geometry));
    const disposed = { geometry: 0, material: 0, map: 0 };
    for (const g of geometry) g.addEventListener('dispose', () => disposed.geometry++);
    meshes[0].material.addEventListener('dispose', () => disposed.material++);
    meshes[0].material.map.addEventListener('dispose', () => disposed.map++);
    const run = actors[0], mesh = meshes[0], position = mesh.position.clone();
    const plants = [];
    for (let i = 0; i <= 60; i++) {
      const foot = animateRaptor(run, { time: i / 30, speed: 8, turn: Math.sin(i / 10) });
      if (!foot) continue;
      mesh.skeleton.getBoneByName('foot' + foot).getWorldPosition(position);
      plants.push({ foot, height: position.y });
    }
    const stopped = animateRaptor(run, { time: 2.5, speed: 8, dead: 1 }) === 0;
    const independent = new Set(meshes.map(m => m.skeleton)).size;
    for (const a of actors) disposeRaptor(a);
    return { independent, stopped, plants, disposed };
  });
  expect(result.independent).toBe(6);
  expect(result.disposed).toEqual({ geometry: 3, material: 1, map: 1 });
  expect(result.stopped).toBe(true);
  expect(result.plants.length).toBeGreaterThanOrEqual(8);
  result.plants.forEach(({ foot, height }, i) => {
    expect(height).toBeCloseTo(0.108, 2);
    if (i) expect(foot).toBe(-result.plants[i - 1].foot);
  });
});
