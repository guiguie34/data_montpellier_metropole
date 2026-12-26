import assert from 'node:assert/strict';
import test from 'node:test';

const { BUS, buildBusGeometry, busGeometry, knowsBus } = await import('../web/maquette/bus.js');

test('knowsBus reconnaît le Lion’s City 12 E et rejette les autres modèles', () => {
  assert.equal(knowsBus("Lion's City 12 E"), true);
  assert.equal(knowsBus('Citadis 402'), false);
  assert.equal(knowsBus(undefined), false);
});

test('géométrie du bus : peu de triangles, cotes exactes et géométrie partagée', () => {
  const geometry = busGeometry();
  assert.equal(busGeometry(), geometry, 'la géométrie doit être partagée entre tous les bus');
  const pos = geometry.getAttribute('position');
  const triangles = pos.count / 3;
  assert.ok(triangles > 400 && triangles < 3000, `nombre de triangles hors cible : ${triangles}`);

  geometry.computeBoundingBox();
  const { min, max } = geometry.boundingBox;
  assert.ok(Math.abs(min.x) < 0.02, `avant attendu à x=0, obtenu ${min.x}`);
  assert.ok(Math.abs(max.x - BUS.length) < 0.02, `arrière attendu à x=${BUS.length}, obtenu ${max.x}`);
  assert.ok(Math.abs(min.y) < 0.01, `pneus posés sur la route à y=0, obtenu ${min.y}`);
  assert.ok(max.y >= BUS.height - 0.1 && max.y <= BUS.height + 0.12, `hauteur totale inattendue : ${max.y}`);
  // Rétroviseurs caméra dépassant légèrement de la caisse de 2,55 m.
  assert.ok(max.z > BUS.width / 2 + 0.1 && max.z < BUS.width / 2 + 0.35);
  assert.ok(min.z < -(BUS.width / 2 + 0.1) && min.z > -(BUS.width / 2 + 0.35));
});

test('flanc droit et flanc gauche distincts, sans miroir, et normales tournées vers l’extérieur', () => {
  const geometry = buildBusGeometry();
  const pos = geometry.getAttribute('position');
  const norm = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');

  const rightV = [];
  const leftV = [];
  let rightOutward = 0;
  let leftOutward = 0;
  let frontOutward = 0;
  let rearOutward = 0;
  let frontU = [];
  let rearU = [];

  for (let i = 0; i < pos.count; i += 1) {
    const [x, y, z] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const [nx, , nz] = [norm.getX(i), norm.getY(i), norm.getZ(i)];
    const [u, v] = [uv.getX(i), uv.getY(i)];
    // Points sur la partie vitrée des flancs (loin des roues, coins et rétroviseurs).
    if (x > 2 && x < 10 && y > 1.3 && y < 2.5) {
      if (z < -1.2) {
        rightV.push(v);
        if (nz < -0.9) rightOutward += 1;
      } else if (z > 1.2) {
        leftV.push(v);
        if (nz > 0.9) leftOutward += 1;
      }
    }
    if (x < 0.15 && Math.abs(z) < 0.8 && y > 1.2 && y < 2.5) {
      frontU.push(u);
      if (nx < -0.9) frontOutward += 1;
    }
    if (x > BUS.length - 0.15 && Math.abs(z) < 0.8 && y > 1.2 && y < 2.5) {
      rearU.push(u);
      if (nx > 0.9) rearOutward += 1;
    }
  }

  assert.ok(rightOutward > 0 && rightOutward === rightV.length, 'normales du flanc droit vers -z');
  assert.ok(leftOutward > 0 && leftOutward === leftV.length, 'normales du flanc gauche vers +z');
  assert.ok(frontOutward > 0 && frontOutward === frontU.length, 'normales de la face avant vers -x');
  assert.ok(rearOutward > 0 && rearOutward === rearU.length, 'normales de la face arrière vers +x');
  // Les deux flancs occupent deux bandes verticales distinctes de l'atlas (portes à droite seulement).
  assert.ok(Math.min(...rightV) > Math.max(...leftV) + 0.05, 'les deux flancs doivent avoir des zones UV séparées');
});

test('arbres sur la chaussée du bus : seuls ceux du passage sont repérés', async () => {
  const { onRoad } = await import('../web/maquette/trees.js');
  const roads = [[[0, 0], [100, 0]], [[0, 50], [0, 80]]];
  assert.equal(onRoad(roads, 50, 1.2), true);
  assert.equal(onRoad(roads, 50, 3), false);
  assert.equal(onRoad(roads, 104, 0), false);
  assert.equal(onRoad(roads, 1, 60), true);
  assert.equal(onRoad([], 50, 0), false);
});
