import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import test from 'node:test';

const SITE = 'https://tramontpel.fr/';
const web = new URL('../web/', import.meta.url);
const read = (path) => readFileSync(new URL(path, web), 'utf8');
const pages = ['', ...readdirSync(web).filter((d) => existsSync(new URL(`${d}/index.html`, web))).map((d) => `${d}/`)];

test('chaque page a son titre, sa description, son adresse et son aperçu', () => {
  const seen = new Set();
  for (const page of pages) {
    const html = read(`${page}index.html`);
    const title = html.match(/<title>(.+?)<\/title>/)[1];
    const description = html.match(/<meta name="description" content="([^"]+)"/)[1];
    assert.match(title, / \| Tramontpel$/, page);
    for (const text of [title, description]) {
      assert.ok(!seen.has(text), `texte répété : ${text}`);
      seen.add(text);
    }
    assert.ok(html.includes(`<link rel="canonical" href="${SITE}${page}">`), page);
    assert.ok(html.includes(`<meta property="og:url" content="${SITE}${page}">`), page);
    assert.equal(html.match(/<h1/g)?.length, 1, page);
    const image = html.match(/<meta property="og:image" content="([^"]+)"/)[1];
    assert.ok(existsSync(new URL(image.replace(SITE, ''), web)), image);
  }
});

test('le plan du site liste toutes les pages, et robots.txt y mène', () => {
  const listed = [...read('sitemap.xml').matchAll(/<loc>(.+?)<\/loc>/g)].map((m) => m[1]);
  assert.deepEqual(listed.sort(), pages.map((p) => SITE + p).sort());
  assert.ok(read('robots.txt').includes(`Sitemap: ${SITE}sitemap.xml`));
});

test('chaque vue mène à la page À propos', () => {
  assert.match(read('app.js'), /href="a-propos\/"/);
  for (const path of ['relief/relief.js', 'elastique/index.html', 'ponctualite/index.html', 'correspondance/index.html', 'maquette/index.html']) {
    assert.match(read(path), /href="\.\.\/a-propos\/"/, path);
  }
});

test('la page À propos mène au code et à la documentation', () => {
  const page = read('a-propos/index.html');
  assert.match(page, /href="https:\/\/github\.com\/guiguie34\/data_montpellier_metropole"/);
  assert.match(page, /href="https:\/\/guiguie34\.github\.io\/data_montpellier_metropole\/contribuer\/"/);
});
