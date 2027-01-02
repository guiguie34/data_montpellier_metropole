import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

const read = (path) => readFileSync(new URL(`../web/${path}`, import.meta.url), 'utf8');

test('chaque vue mène aux mentions légales', () => {
  assert.match(read('app.js'), /href="mentions-legales\/"/);
  for (const path of ['relief/relief.js', 'elastique/index.html', 'ponctualite/index.html', 'correspondance/index.html', 'maquette/index.html']) {
    assert.match(read(path), /href="\.\.\/mentions-legales\/"/, path);
  }
});

test('la page nomme l’hébergeur, le pays du serveur et un contact', () => {
  const page = read('mentions-legales/index.html');
  for (const text of ['OVH SAS', 'Mumbai, en Inde', 'mailto:', 'CNIL', 'OpenFreeMap']) assert.ok(page.includes(text), text);
});
