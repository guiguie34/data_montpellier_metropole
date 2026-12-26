// La métropole, par quartiers de 3 km × 2 km : on ne garde en mémoire que ceux qu'on regarde.
import * as THREE from '../vendor/three/three.module.min.js';
import { Ground, Rails, lambert, unzip } from './geo.js';
import { breathe } from './air.js';
import { monumentsIn, trim } from './monuments.js';
import { facadesIn } from './facades.js';
import { stationsIn } from './stations.js';
import { cityMaterial, photoMaterial } from './surfaces.js';
import { Forest } from './trees.js';

const PARALLEL = 6;
const DETAIL_REACH = 1100; // m ; au-delà, la photo d'ensemble suffit
const NEAREST = 700; // m ; un quartier plus proche que cela du regard est toujours chargé
const FARTHEST = 2600; // m ; on ne va jamais chercher plus loin, même de très haut
const KEEP = 900; // m de marge avant de libérer un quartier
const FAR_GROUND = 650; // m ; au-delà, le sol est dessiné avec une maille de FAR_STEP mètres
const FAR_STEP = 16;
const STATIONS = 900; // m ; au-delà, un quai ne se voit plus
const PIXEL = 0.00077; // taille d'un pixel, par mètre de distance
const LOADING = 6; // photos détaillées demandées en même temps
const HURRY = 100; // m parcourus entre deux passages ; au-delà, on ne fait que survoler
const HOLES = 10; // quartiers que le décor lointain peut laisser voir

const at = (name) => new URL(`tiles/${name}`, import.meta.url).href;
const images = new THREE.TextureLoader();

async function photo(url, color = true) {
  const texture = await images.loadAsync(url);
  if (color) texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = 8;
  return texture;
}

async function json(url) {
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(url);
  return answer.json();
}

/** Un quartier : son sol, ses bâtiments, ses arbres et ses lampadaires. */
class District {
  constructor(city, column, row) {
    const { width, depth } = city;
    this.city = city;
    this.small = city.small;
    this.id = `${column}_${row}`;
    this.group = new THREE.Group();
    this.tiles = [];
    this.monuments = [];
    this.centre = { x: column * width, z: -row * depth };
    this.west = this.centre.x - width / 2;
    this.south = this.centre.z + depth / 2;
    this.ready = false; // relief connu : on peut y poser une rame
    this.gone = false;
    // Les réglages de lumière sont ceux de la ville ; les images sont propres au quartier.
    this.look = {
      ...city.shared, overview: { value: null }, lampLight: { value: null }, skyView: { value: null }, places: { value: null },
      citySize: { value: new THREE.Vector2(width, depth) },
      cityCentre: { value: new THREE.Vector2(this.centre.x, -this.centre.z) },
    };
    this.forest = new Forest(this.small, this.look);
  }

  /** Adresse d'un fichier ; datée par la version du quartier, le navigateur le garde sans plus rien redemander. */
  path(name) { return at(`${this.id}/${name}${this.version ? `?v=${this.version}` : ''}`); }

  /** Distance d'un point au bord du quartier ; zéro à l'intérieur. */
  distance({ x, z }) {
    const { width, depth } = this.city;
    return Math.hypot(Math.max(0, Math.abs(x - this.centre.x) - width / 2), Math.max(0, Math.abs(z - this.centre.z) - depth / 2));
  }

  /** Charge tout le quartier, en commençant par les tuiles proches de `target`. */
  async load(target, onProgress = () => {}) {
    // Réécrit en dernier à chaque construction du quartier : son empreinte sert de version aux autres fichiers.
    const answer = await fetch(this.path('maquette.json'));
    if (!answer.ok) throw new Error(answer.url);
    this.version = (answer.headers.get('etag') ?? '').replace(/\W/g, '');
    const [info, profiles, soil, lamps, overview, light, skyView, places] = await Promise.all([
      answer.json(), json(this.path('voies.json')), unzip(this.path('sol.bin.gz')),
      fetch(this.path('lampes.bin')).then((r) => r.arrayBuffer()),
      photo(this.path('ensemble.webp')), photo(this.path('lumiere.webp'), false),
      photo(this.path('ciel.webp'), false), photo(this.path('usages.webp'), false),
    ]);
    Object.assign(this.look.overview, { value: overview });
    Object.assign(this.look.lampLight, { value: light });
    Object.assign(this.look.skyView, { value: skyView });
    Object.assign(this.look.places, { value: places });
    if (this.gone) return this.dispose();
    this.info = info;
    const { columns, rows, tile, groundStep } = info;
    this.ground = new Ground(new Uint16Array(soil), {
      west: this.west, south: this.south, step: groundStep, scale: 100,
      columns: (columns * tile) / groundStep + 1, rows: (rows * tile) / groundStep + 1,
    });
    this.rails = new Rails(profiles, this.ground);
    this.light(new Uint16Array(lamps));
    this.ready = true;

    const queue = [];
    for (let row = 0; row < rows; row += 1) {
      for (let column = 0; column < columns; column += 1) {
        const x = this.west + (column + 0.5) * tile;
        const z = this.south - (row + 0.5) * tile;
        queue.push({ column, row, x, z, far: Math.hypot(x - target.x, z - target.z) });
      }
    }
    queue.sort((a, b) => a.far - b.far);
    const total = queue.length;
    let failed = 0;
    const work = async () => {
      while (queue.length && !this.gone) {
        const spot = queue.shift();
        try {
          const content = await unzip(this.path(`${spot.column}-${spot.row}.bin.gz`));
          if (!this.gone) this.build(spot, content);
        } catch (error) {
          failed += 1;
          console.warn('Tuile absente', this.id, spot.column, spot.row, error);
        }
        onProgress(1 - queue.length / total);
      }
    };
    // Façades photographiées : seulement au centre-ville.
    await Promise.all([this.id === '0_0' && this.streetPhotos(), this.landmarks(), ...Array.from({ length: PARALLEL }, work)]);
    if (this.gone) return this.dispose();
    if (failed) throw new Error(`${failed} tuiles manquantes`);
    return undefined;
  }

  build(spot, buffer) {
    const { tile, unit, groundStep: step } = this.info;
    const [corners, indices, nodes, faces, trees, largest, large] = new Uint32Array(buffer, 0, 7);
    let offset = 28;
    const take = (Type, count) => {
      const part = new Type(buffer, offset, count);
      offset += Math.ceil(part.byteLength / 4) * 4;
      return part;
    };
    const west = spot.x - tile / 2;
    const south = spot.z + tile / 2;
    const material = cityMaterial(this.look, new THREE.Vector4(west, -south, tile, tile));

    const shape = new THREE.InterleavedBuffer(take(Int16Array, corners * 8), 8);
    const side = new THREE.InterleavedBuffer(take(Int8Array, corners * 4), 4);
    const read = (buffer_, size, start, normalized = false) =>
      new THREE.InterleavedBufferAttribute(buffer_, size, start, normalized);
    const order = take(Uint32Array, indices);
    const meshes = [];
    let block = null;
    if (corners) {
      const built = new THREE.BufferGeometry();
      built.setAttribute('position', read(shape, 3, 0));
      built.setAttribute('foot', read(shape, 1, 3));
      built.setAttribute('wall', read(shape, 4, 4));
      built.setAttribute('normal', read(side, 3, 0, true));
      built.setAttribute('code', read(side, 1, 3));
      built.setIndex(new THREE.BufferAttribute(order, 1));
      block = built;
      const mesh = new THREE.Mesh(built, material);
      mesh.scale.setScalar(unit);
      mesh.position.set(west, 0, south);
      meshes.push(mesh);
    }

    const soil = take(Uint16Array, nodes * 3);
    const surface = new THREE.BufferGeometry();
    const points = new Float32Array(nodes * 3);
    const feet = new Float32Array(nodes);
    for (let i = 0; i < nodes; i += 1) {
      points[i * 3] = soil[i * 3] * step;
      points[i * 3 + 1] = soil[i * 3 + 2] / 100;
      points[i * 3 + 2] = -soil[i * 3 + 1] * step;
      feet[i] = soil[i * 3 + 2] / 100 / 0.02;
    }
    surface.setAttribute('position', new THREE.BufferAttribute(points, 3));
    surface.setAttribute('foot', new THREE.BufferAttribute(feet, 1));
    surface.setIndex(new THREE.BufferAttribute(take(Uint16Array, faces), 1));
    // Les faces du sol doivent regarder vers le haut.
    surface.computeVertexNormals();
    if (surface.attributes.normal.getY(0) < 0) {
      const list = surface.index.array;
      for (let i = 0; i < list.length; i += 3) [list[i], list[i + 1]] = [list[i + 1], list[i]];
      surface.computeVertexNormals();
    }
    const floor = new THREE.Mesh(surface, material);
    floor.position.set(west, 0, south);
    meshes.push(floor);

    const { crowns = [], trunks } = trees ? this.forest.plant(take(Uint16Array, trees * 7), trees, west, south) : {};
    if (trunks) {
      meshes.push(...crowns, trunks);
      // Le relevé des arbres est antérieur au Bustram : certains poussent encore sur sa chaussée.
      this.city.roads.then((roads) => {
        const near = roads.filter((road) => road.some(([x, z]) => Math.hypot(x - spot.x, z - spot.z) < 2 * tile));
        if (!this.gone && near.length && this.forest.clear(trunks, near)) this.city.onChange();
      });
    }
    for (const mesh of meshes) {
      mesh.castShadow = mesh !== floor;
      mesh.receiveShadow = true;
      mesh.updateMatrixWorld();
      mesh.matrixAutoUpdate = false;
      this.group.add(mesh);
    }
    this.tiles.push({ ...spot, photo: this.path(`${spot.column}-${spot.row}.webp`), forest: this.forest, material, crowns, trunks, block, floor, grounds: [surface, this.farGround(west, south, tile)], sizes: [largest, large, indices], state: 'none' });
  }

  /** Monuments modélisés à part. */
  async landmarks() {
    const { west, south } = this.city.info;
    const locate = (east, north) => [east - west - this.city.width / 2, south + this.city.depth / 2 - north];
    try {
      const found = await monumentsIn((x, z) => this.distance({ x, z }) === 0, locate);
      if (this.gone) return; // le quartier a été libéré entre-temps
      for (const monument of found) {
        this.group.add(monument);
        const meshes = [];
        monument.traverse((part) => { if (part.geometry?.userData.areas) meshes.push(part); });
        this.monuments.push({ x: monument.position.x, z: monument.position.z, meshes });
      }
    } catch (error) {
      console.warn('Monument absent', error);
    }
    try {
      const meshes = await facadesIn((x, z) => this.distance({ x, z }) === 0, locate);
      if (this.gone) return;
      if (meshes.length) {
        this.group.add(...meshes);
        const { x, z } = meshes[0].geometry.boundingSphere?.center ?? (meshes[0].geometry.computeBoundingSphere(), meshes[0].geometry.boundingSphere.center);
        this.monuments.push({ x, z, meshes: meshes.filter((mesh) => mesh.geometry.userData.areas) });
      }
    } catch (error) {
      console.warn('Façades en relief absentes', error);
    }
    try {
      const level = (lines, x, z) => lines.map((line) => this.rails.height(line, x, z)).find((y) => y !== null) ?? this.ground.height(x, z);
      const stations = await stationsIn((x, z) => this.distance({ x, z }) === 0, locate, level, await this.city.colors);
      if (this.gone) return;
      this.stations = stations;
      if (stations.length) this.group.add(...stations);
    } catch (error) {
      console.warn('Stations absentes', error);
    }
  }

  /** Sol simplifié d'une tuile, pour la voir de loin : grille régulière et jupe qui cache les raccords. */
  farGround(west, south, tile) {
    const cells = tile / FAR_STEP;
    const side = cells + 3; // un rang de plus tout autour, replié vers le bas
    const points = new Float32Array(side * side * 3);
    const normals = new Float32Array(side * side * 3);
    const feet = new Float32Array(side * side);
    const faces = [];
    const inside = (i) => Math.min(cells, Math.max(0, i - 1));
    const slope = new THREE.Vector3();
    for (let row = 0, i = 0; row < side; row += 1) {
      for (let column = 0; column < side; column += 1, i += 1) {
        const [x, z] = [inside(column) * FAR_STEP, -inside(row) * FAR_STEP];
        const level = (dx, dz) => this.ground.height(west + x + dx, south + z + dz);
        const y = level(0, 0);
        const hem = column === 0 || row === 0 || column === side - 1 || row === side - 1;
        slope.set(level(-8, 0) - level(8, 0), 16, level(0, -8) - level(0, 8)).normalize().toArray(normals, i * 3);
        points.set([x, hem ? y - 5 : y, z], i * 3);
        feet[i] = y / 0.02;
        if (row && column) faces.push(i - side - 1, i - side, i, i - side - 1, i, i - 1);
      }
    }
    const shape = new THREE.BufferGeometry();
    shape.setAttribute('position', new THREE.BufferAttribute(points, 3));
    shape.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
    shape.setAttribute('foot', new THREE.BufferAttribute(feet, 1));
    shape.setIndex(faces);
    return shape;
  }

  /** Façades photographiées depuis la rue, posées sur celles que dessine la maquette. */
  async streetPhotos() {
    try {
      const answer = await fetch(this.path('facades.json'));
      if (!answer.ok) return; // facultatif : voir tools/build_facades.py
      const { offset, unit, pages } = await answer.json();
      const data = await (await fetch(this.path('facades.bin'))).arrayBuffer();
      const read = (Type, size, start, normalized) => new THREE.InterleavedBufferAttribute(
        new THREE.InterleavedBuffer(new Type(data), 16 / Type.BYTES_PER_ELEMENT), size, start, normalized);
      const shape = new THREE.BufferGeometry();
      shape.setAttribute('position', read(Int16Array, 3, 0));
      shape.setAttribute('foot', read(Int16Array, 1, 3));
      shape.setAttribute('place', read(Uint16Array, 2, 4, true));
      shape.setAttribute('normal', read(Int8Array, 3, 12, true));
      let start = 0;
      const materials = await Promise.all(pages.map(async (count, page) => {
        shape.addGroup(start, count, page);
        start += count;
        const [colors, marks] = await Promise.all([this.sheet(`facades-${page}.webp`, 4096), this.sheet(`facades-${page}-nuit.webp`, 2048)]);
        colors.colorSpace = THREE.SRGBColorSpace;
        const material = photoMaterial(this.look, colors, marks);
        material.userData.maps = [colors, marks];
        return material;
      }));
      const mesh = new THREE.Mesh(shape, materials);
      mesh.scale.setScalar(unit);
      mesh.position.fromArray(offset);
      mesh.receiveShadow = true;
      this.group.add(mesh);
    } catch (error) {
      console.warn('Façades photographiées absentes', error); // restent les façades dessinées
    }
  }

  /** Grande image, réduite de moitié sur téléphone pour ménager la mémoire. */
  async sheet(name, width) {
    const loader = new THREE.ImageBitmapLoader();
    loader.setOptions({ colorSpaceConversion: 'none', premultiplyAlpha: 'none', ...(this.small && { resizeWidth: width / 2, resizeQuality: 'high' }) });
    const texture = new THREE.Texture(await loader.loadAsync(this.path(name)));
    texture.flipY = false;
    texture.anisotropy = 8;
    texture.needsUpdate = true;
    return texture;
  }

  /** Lampadaires, visibles la nuit seulement. */
  light(data) {
    if (!data.length) return;
    const points = new Float32Array(data.length);
    for (let i = 0; i < data.length; i += 3) {
      points[i] = this.west + data[i] / 20;
      points[i + 1] = data[i + 1] / 20 + 6;
      points[i + 2] = this.south - data[i + 2] / 20;
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(points, 3));
    this.group.add(new THREE.Points(geometry, this.city.lampMaterial));
  }

  /** Rend la mémoire de la carte graphique. */
  dispose() {
    this.gone = true;
    this.ready = false;
    this.group.removeFromParent();
    const shapes = new Set();
    this.group.traverse((mesh) => {
      if (mesh.isInstancedMesh) mesh.dispose(); // formes partagées avec les autres quartiers
      else if (mesh.geometry) shapes.add(mesh.geometry);
      for (const material of [mesh.material].flat()) {
        for (const map of material?.userData?.maps ?? []) map.dispose();
        if (material && material !== this.city.lampMaterial && material !== this.forest.bark) material.dispose();
      }
    });
    for (const shape of shapes) shape.dispose();
    for (const tile of this.tiles) {
      tile.state = 'gone';
      for (const ground of tile.grounds) ground.dispose();
      tile.material.userData.detail.value?.dispose();
    }
    for (const name of ['overview', 'lampLight', 'skyView', 'places']) this.look[name].value?.dispose();
    this.forest.dispose();
    this.tiles = [];
    this.monuments = [];
  }
}

export class City {
  constructor({ small = false } = {}) {
    this.small = small;
    this.group = new THREE.Group();
    this.districts = new Map();
    this.maxDetails = small ? 12 : 44;
    this.maxDistricts = small ? 2 : 6;
    this.thrift = small ? 1.4 : 1; // monte quand l'appareil peine : tout se simplifie de plus près
    this.colors = new Promise((resolve) => { this.paint = resolve; }); // couleur de chaque ligne
    this.roads = new Promise((resolve) => { this.clearRoads = resolve; }); // chaussées des bus, en [x, z]
    this.onChange = () => {};
    this.shared = {
      night: { value: 0 }, awake: { value: 0 }, open: { value: 0 }, time: { value: 0 },
      sunWay: { value: new THREE.Vector3(0, 1, 0) }, sunTint: { value: new THREE.Color() },
      zenith: { value: new THREE.Color() }, horizon: { value: new THREE.Color() },
    };
    this.lampMaterial = lampMaterial(this.shared.night);
    this.holes = { value: Array.from({ length: HOLES }, () => new THREE.Vector4(1, 1, 0, 0)) };
  }

  /** Lit la liste des quartiers et dessine le décor lointain. */
  async open() {
    this.info = await json(at('metropole.json'));
    const { tile, columns, rows, blocks, horizon } = this.info;
    this.width = columns * tile;
    this.depth = rows * tile;
    this.known = new Set(blocks.map(([x, y]) => `${x}_${y}`));
    const [heights, view] = await Promise.all([
      fetch(at('lointain.bin')).then((r) => r.arrayBuffer()), photo(at('lointain.webp')),
    ]);
    const [across, deep] = horizon.size;
    this.horizon = new Ground(new Uint16Array(heights), {
      west: horizon.west - this.width / 2, south: this.depth / 2 - horizon.south, step: horizon.step, scale: 10, columns: across, rows: deep,
    });
    this.paintHorizon(view);
    const [xs, ys] = [0, 1].map((i) => blocks.map((b) => b[i]));
    this.bounds = {
      west: (Math.min(...xs) - 0.5) * this.width, east: (Math.max(...xs) + 0.5) * this.width,
      north: -(Math.max(...ys) + 0.5) * this.depth, south: -(Math.min(...ys) - 0.5) * this.depth,
    };
  }

  /** Relief et photo de toute la métropole ; troué là où un quartier détaillé prend le relais. */
  paintHorizon(view) {
    const { west, south, step, columns, rows } = this.horizon;
    const geometry = new THREE.PlaneGeometry(1, 1, columns - 1, rows - 1);
    const { position, uv } = geometry.attributes;
    for (let i = 0; i < position.count; i += 1) {
      const [column, line] = [i % columns, Math.floor(i / columns)]; // première ligne au nord
      const row = rows - 1 - line;
      const [x, z] = [west + column * step, south - row * step];
      position.setXYZ(i, x, this.horizon.heights[row * columns + column] / 10 - 1.5, z);
      uv.setXY(i, column / (columns - 1), 1 - line / (rows - 1));
    }
    geometry.computeVertexNormals();
    const material = breathe(new THREE.MeshLambertMaterial({ map: view }), 'far', (shader) => {
      shader.uniforms.holes = this.holes;
      shader.vertexShader = `varying vec2 vPlace;\n${shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvPlace = position.xz;')}`;
      shader.fragmentShader = `varying vec2 vPlace; uniform vec4 holes[${HOLES}];\n${shader.fragmentShader.replace('#include <map_fragment>', `
        for (int i = 0; i < ${HOLES}; i++) {
          if (vPlace.x > holes[i].x && vPlace.x < holes[i].z && vPlace.y > holes[i].y && vPlace.y < holes[i].w) discard;
        }
        #include <map_fragment>`)}`;
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    this.group.add(mesh);
  }

  /** Découpe le décor lointain sous les quartiers prêts. */
  dig() {
    const ready = [...this.districts.values()].filter((d) => d.complete);
    const isReady = (x, z) => ready.some((d) => d.distance({ x, z }) === 0);
    this.holes.value.forEach((hole, i) => {
      const d = ready[i];
      if (!d) return hole.set(1, 1, 0, 0);
      const { x, z } = d.centre;
      // Le décor passe un peu sous le bord extérieur ; entre deux quartiers prêts, il n'a rien à y faire.
      const edge = (dx, dz) => (isReady(x + dx * (this.width / 2 + 5), z + dz * (this.depth / 2 + 5)) ? -1 : 2);
      return hole.set(d.west + edge(-1, 0), d.south - this.depth + edge(0, -1), d.west + this.width - edge(1, 0), d.south - edge(0, 1));
    });
  }

  // ----- Repère -----

  /** Position dans la maquette d'un point géographique. */
  place(lon, lat) {
    const [east, north] = lambert(lon, lat);
    return [east - this.info.west - this.width / 2, this.info.south + this.depth / 2 - north];
  }

  idAt(x, z) { return `${Math.round(x / this.width)}_${Math.round(-z / this.depth)}`; }

  /** Quartier modélisé à cet endroit, chargé ou non. */
  exists(x, z) { return this.known.has(this.idAt(x, z)); }

  /** Quartier dont le relief est chargé. */
  covers(x, z) {
    const district = this.districts.get(this.idAt(x, z));
    return district?.ready ? district : null;
  }

  height(x, z) { return (this.covers(x, z)?.ground ?? this.horizon).height(x, z); }

  /** Altitude d'une rame : celle de sa voie, sinon celle du sol. */
  railHeight(line, x, z) { return this.covers(x, z)?.rails.height(line, x, z) ?? this.height(x, z); }

  // ----- Chargement -----

  /** Charge un quartier ; sans effet s'il l'est déjà. */
  async fetchDistrict(id, target, onProgress) {
    const [column, row] = id.split('_').map(Number);
    const district = new District(this, column, row);
    this.districts.set(id, district);
    this.group.add(district.group);
    try {
      await district.load(target, (share) => {
        // Le décor s'efface quand le quartier est assez avancé pour le remplacer.
        if (share === 1 && !district.gone) {
          district.complete = true;
          this.dig();
        }
        this.onChange();
        onProgress?.(share);
      });
    } catch (error) {
      district.dispose();
      this.districts.delete(id);
      this.dig();
      this.failed ??= new Set();
      this.failed.add(id);
      throw error;
    }
  }

  /** Tient chargés les quartiers autour du regard, un à la fois, et libère les plus lointains. */
  stream(target, distance) {
    const reach = THREE.MathUtils.clamp(distance * 1.1, NEAREST, FARTHEST);
    const gap = (id) => {
      const [column, row] = id.split('_').map(Number);
      return Math.hypot(
        Math.max(0, Math.abs(target.x - column * this.width) - this.width / 2),
        Math.max(0, Math.abs(target.z + row * this.depth) - this.depth / 2),
      );
    };
    const wanted = [...this.known].map((id) => ({ id, far: gap(id) })).filter(({ id, far }) => far < reach && !this.failed?.has(id))
      .sort((a, b) => a.far - b.far).slice(0, this.maxDistricts);
    const near = new Set(wanted.map(({ id }) => id));
    for (const [id, district] of this.districts) {
      const crowded = this.districts.size > this.maxDistricts && !near.has(id);
      if (gap(id) > reach + KEEP || crowded) {
        district.gone = true; // un chargement en cours s'arrête de lui-même
        district.dispose();
        this.districts.delete(id);
        this.dig();
      }
    }
    if (this.loading && this.districts.has(this.loading)) return;
    const next = wanted.find(({ id }) => !this.districts.has(id));
    if (!next) return;
    this.loading = next.id;
    this.fetchDistrict(next.id, target, (share) => { this.progress = share; })
      .catch((error) => console.warn(error))
      .finally(() => { if (this.loading === next.id) this.loading = null; });
  }

  /** Photo et arbres détaillés près du regard seulement, pour ménager la carte graphique. */
  focus(eye, camera) {
    const ranked = [...this.districts.values()].flatMap((d) => d.tiles)
      .map((tile) => ({ tile, far: Math.max(0, Math.hypot(tile.x - eye.x, tile.z - eye.z, eye.y / 2) - 180) }))
      .sort((a, b) => a.far - b.far);
    // En plein déplacement, on n'appelle pas les photos des lieux qu'on ne fait que traverser.
    const hurried = this.lastEye?.distanceTo(eye) > HURRY;
    this.lastEye = eye;
    let loading = ranked.filter(({ tile }) => tile.state === 'loading').length;
    ranked.forEach(({ tile, far }, rank) => {
      // Les petites faces ne font pas un pixel de loin : cheminées, rebords, décrochements.
      // De très haut, tout est loin, même ce qui est au centre de l'image.
      const coarse = Math.max(far, Math.hypot(tile.x - camera.x, tile.z - camera.z, camera.y) - 600) * this.thrift;
      tile.block?.setDrawRange(0, tile.sizes[coarse > 850 ? 0 : coarse > 420 ? 1 : 2]);
      tile.floor.geometry = tile.grounds[coarse > FAR_GROUND ? 1 : 0];
      tile.forest.detail(tile.crowns, far * this.thrift);
      if (tile.trunks) tile.trunks.visible = coarse < 900;
      for (const crown of tile.crowns) crown.visible = far * this.thrift < 2600;
      const wanted = rank < this.maxDetails && far < DETAIL_REACH;
      const { detail, hasDetail } = tile.material.userData;
      if (wanted && tile.state === 'none' && !hurried && loading < LOADING) {
        loading += 1;
        tile.state = 'loading';
        photo(tile.photo).then((texture) => {
          if (tile.state === 'gone') return texture.dispose();
          detail.value = texture;
          hasDetail.value = 1;
          tile.state = 'ready';
          return undefined;
        }, () => { tile.state = 'failed'; });
      } else if (!wanted && tile.state === 'ready' && rank > this.maxDetails * 1.5) {
        detail.value.dispose();
        detail.value = null;
        hasDetail.value = 0;
        tile.state = 'none';
      }
    });
    for (const district of this.districts.values()) {
      for (const { x, z, meshes } of district.monuments) {
        // Un grand monument s'étend loin de son centre : on compte depuis son bord.
        const away = Math.max(0, Math.hypot(x - camera.x, z - camera.z, camera.y - 40) - 150) * this.thrift;
        trim(meshes, 1.2 * (away * PIXEL) ** 2);
      }
      const near = district.distance(camera) * this.thrift;
      const high = camera.y * this.thrift;
      for (const mesh of district.stations ?? []) mesh.visible = Math.hypot(near, high) < STATIONS;
    }
  }
}

/** Points lumineux des lampadaires. */
function lampMaterial(night) {
  const material = new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    uniforms: { night, size: { value: 1 } },
    vertexShader: /* glsl */ `
      uniform float size; varying float vFade;
      void main() {
        vec4 eye = modelViewMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * eye;
        float wanted = size * 1.5 / -eye.z;
        gl_PointSize = clamp(wanted, 1.6, 60.0);
        vFade = min(1.0, wanted / 1.6 + 0.25) * exp(eye.z / 2600.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform float night; varying float vFade;
      void main() {
        float d = length(gl_PointCoord - 0.5) * 2.0;
        float glow = pow(max(0.0, 1.0 - d), 2.2);
        gl_FragColor = vec4(vec3(1.0, 0.72, 0.40) * glow * night * vFade, 1.0);
      }`,
  });
  return material;
}
