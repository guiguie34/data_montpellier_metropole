// Le relief : chaque ligne est un mur dont la crête suit le flux de voyageurs, et chaque altitude a
// sa couleur, comme les strates d'une maquette. Les trams roulent sur la crête.
import { MercatorCoordinate } from '../vendor/maplibre/maplibre-gl.mjs';

const POINT_EVERY_M = 45;
const JOIN = 0.42; // part du tronçon, de chaque côté, où la crête rejoint le tronçon voisin

const RIDGE_VERTEX = `#version 300 es
in vec2 place; in vec2 normal; in vec3 corner; in float height;
uniform mat4 matrix; uniform float width, tall, flatness;
out float altitude; out float facing; out float crest;
void main() {
  crest = corner.y;
  altitude = height * mix(corner.y, 1.0, flatness);
  facing = corner.z > 0.5 ? 1.0 : 0.80 + 0.16 * dot(normal * corner.x, vec2(-0.6, -0.8));
  gl_Position = matrix * vec4(place + normal * corner.x * width, height * corner.y * tall, 1.0);
}`;
const RIDGE_FRAGMENT = `#version 300 es
precision highp float;
in float altitude; in float facing; in float crest;
uniform vec3 ramp[6]; uniform float flatness, opacity;
out vec4 color;
void main() {
  float x = clamp(altitude, 0.0, 1.0) * 4.0;
  int i = int(min(floor(x), 3.0));
  vec3 paint = mix(ramp[i], ramp[i + 1], x - float(i));
  float layer = altitude * 10.0;
  float seam = 1.0 - smoothstep(0.0, 1.4, abs(fract(layer + 0.5) - 0.5) / max(fwidth(layer), 1e-4));
  paint *= mix(facing, 1.0, flatness) * (1.0 - 0.16 * seam * (1.0 - flatness) * step(0.3, layer));
  float solid = opacity * (1.0 - 0.45 * flatness) * mix(1.0, altitude > 0.0005 ? 1.0 : 0.3, flatness);
  color = vec4(mix(paint, ramp[5], flatness) * solid, solid);
}`;
const TRAM_VERTEX = `#version 300 es
in vec3 box; in vec3 side;
uniform mat4 matrix; uniform vec4 pose; uniform vec3 size;
out float light;
void main() {
  vec2 p = box.xy * size.xy;
  vec2 turned = vec2(p.x * pose.w - p.y * pose.z, p.x * pose.z + p.y * pose.w);
  vec2 n = vec2(side.x * pose.w - side.y * pose.z, side.x * pose.z + side.y * pose.w);
  light = side.z > 0.5 ? 1.08 : 0.78 + 0.16 * dot(n, vec2(-0.6, -0.8));
  gl_Position = matrix * vec4(pose.xy + turned, box.z * size.z, 1.0);
}`;
const TRAM_FRAGMENT = `#version 300 es
precision highp float;
in float light; uniform vec4 paint; out vec4 color;
void main() { color = vec4(min(paint.rgb * light, 1.0) * paint.a, paint.a); }`;

function program(gl, vertex, fragment) {
  const result = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(result, shader);
  }
  gl.linkProgram(result);
  const uniform = {};
  for (let i = gl.getProgramParameter(result, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i -= 1) {
    const { name } = gl.getActiveUniform(result, i);
    uniform[name.replace('[0]', '')] = gl.getUniformLocation(result, name);
  }
  return { id: result, uniform, attribute: (name) => gl.getAttribLocation(result, name) };
}

const ease = (x) => x * x * (3 - 2 * x);

export class Ridges {
  id = 'ridges';
  type = 'custom';
  renderingMode = '3d';

  constructor(sections, origin) {
    this.origin = MercatorCoordinate.fromLngLat(origin);
    this.unit = this.origin.meterInMercatorCoordinateUnits();
    this.trams = [];
    this.view = { flatness: 0, tall: 0, width: 10, tramWidth: 10, opacity: 1, ramp: [], tramScale: 1, tramOpacity: 1 };
    this.build(sections);
  }

  /** Mètres vers l'est et vers le sud depuis l'origine. */
  local([lon, lat]) {
    const { x, y } = MercatorCoordinate.fromLngLat([lon, lat]);
    return [(x - this.origin.x) / this.unit, (y - this.origin.y) / this.unit];
  }

  build(sections) {
    this.points = []; // { x, y, nx, ny, section, along }
    const places = [], normals = [], corners = [];
    this.vertexPoint = [];
    // [côté, haut, dessus] des trois faces : deux flancs et la crête.
    const faces = [[[-1, 0, 0], [-1, 1, 0]], [[1, 0, 0], [1, 1, 0]], [[-1, 1, 1], [1, 1, 1]]];
    sections.forEach((section, index) => {
      const path = resample(section.path.map((p) => this.local(p)));
      const first = this.points.length;
      path.forEach(([x, y], i) => {
        const [ax, ay] = path[Math.max(0, i - 1)];
        const [bx, by] = path[Math.min(path.length - 1, i + 1)];
        const length = Math.hypot(bx - ax, by - ay) || 1;
        this.points.push({
          x, y, nx: -(by - ay) / length, ny: (bx - ax) / length,
          section: index, along: i / (path.length - 1), height: 0,
        });
      });
      const add = (point, corner) => {
        const p = this.points[point];
        places.push(p.x, p.y);
        normals.push(p.nx, p.ny);
        corners.push(...corner);
        this.vertexPoint.push(point);
      };
      const final = this.points.length - 1;
      for (let i = first; i < final; i += 1) {
        for (const [low, high] of faces) {
          add(i, low); add(i + 1, low); add(i, high);
          add(i, high); add(i + 1, low); add(i + 1, high);
        }
      }
      // Les deux bouts sont fermés, sinon on verrait l'intérieur du mur aux terminus.
      for (const i of [first, final]) {
        for (const corner of [[-1, 0, 0], [1, 0, 0], [-1, 1, 0], [-1, 1, 0], [1, 0, 0], [1, 1, 0]]) add(i, corner);
      }
    });
    this.static = [places, normals, corners].map((v) => new Float32Array(v));
    this.heights = new Float32Array(this.vertexPoint.length);
    // Tronçons qui se rejoignent à un arrêt : leurs crêtes s'y retrouvent à la même hauteur.
    this.joints = new Map();
    sections.forEach(({ ends }, index) => {
      for (const end of ends) this.joints.set(end, [...(this.joints.get(end) ?? []), index]);
    });
    this.ends = sections.map((s) => s.ends);
  }

  /** `values` : hauteur de chaque tronçon, de 0 à 1. */
  setValues(values) {
    const joint = new Map();
    for (const [end, around] of this.joints) {
      const used = around.map((i) => values[i]).filter((v) => v > 0);
      joint.set(end, used.length ? used.reduce((a, b) => a + b) / used.length : 0);
    }
    for (const point of this.points) {
      const value = values[point.section];
      const [start, end] = this.ends[point.section];
      const { along } = point;
      if (!value) point.height = 0;
      else if (along < JOIN) point.height = mix(joint.get(start), value, ease(along / JOIN));
      else if (along > 1 - JOIN) point.height = mix(joint.get(end), value, ease((1 - along) / JOIN));
      else point.height = value;
    }
    this.vertexPoint.forEach((point, i) => { this.heights[i] = this.points[point].height; });
    this.stale = true;
  }

  heightAt(x, y) {
    let best = 90 ** 2;
    let height = 0;
    for (const p of this.points) {
      const gap = (p.x - x) ** 2 + (p.y - y) ** 2;
      if (gap < best || (gap === best && p.height > height)) { best = gap; height = p.height; }
    }
    return height;
  }

  onAdd(map, gl) {
    this.ridge = program(gl, RIDGE_VERTEX, RIDGE_FRAGMENT);
    this.tram = program(gl, TRAM_VERTEX, TRAM_FRAGMENT);
    const attach = (target, name, data, size) => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
      gl.bufferData(gl.ARRAY_BUFFER, data, name === 'height' ? gl.DYNAMIC_DRAW : gl.STATIC_DRAW);
      gl.enableVertexAttribArray(target.attribute(name));
      gl.vertexAttribPointer(target.attribute(name), size, gl.FLOAT, false, 0, 0);
      return buffer;
    };
    this.ridgeArray = gl.createVertexArray();
    gl.bindVertexArray(this.ridgeArray);
    attach(this.ridge, 'place', this.static[0], 2);
    attach(this.ridge, 'normal', this.static[1], 2);
    attach(this.ridge, 'corner', this.static[2], 3);
    this.heightBuffer = attach(this.ridge, 'height', this.heights, 1);
    this.tramArray = gl.createVertexArray();
    gl.bindVertexArray(this.tramArray);
    const [box, side] = cube();
    attach(this.tram, 'box', box, 3);
    attach(this.tram, 'side', side, 3);
    gl.bindVertexArray(null);
  }

  render(gl, { defaultProjectionData }) {
    const { view } = this;
    if (!view.ramp.length) return;
    this.matrix = localMatrix(defaultProjectionData.mainMatrix, this.origin, this.unit);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    gl.disable(gl.CULL_FACE);
    gl.disable(gl.STENCIL_TEST);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);

    let u = this.ridge.uniform;
    gl.useProgram(this.ridge.id);
    gl.bindVertexArray(this.ridgeArray);
    if (this.stale) {
      gl.bindBuffer(gl.ARRAY_BUFFER, this.heightBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, this.heights);
      this.stale = false;
    }
    gl.uniformMatrix4fv(u.matrix, false, this.matrix);
    gl.uniform1f(u.width, view.width);
    gl.uniform1f(u.tall, view.tall);
    gl.uniform1f(u.flatness, view.flatness);
    gl.uniform1f(u.opacity, view.opacity);
    gl.uniform3fv(u.ramp, view.ramp.flat());
    if (view.opacity > 0.01) gl.drawArrays(gl.TRIANGLES, 0, this.heights.length);

    if (view.tramOpacity > 0.01) {
      u = this.tram.uniform;
      gl.useProgram(this.tram.id);
      gl.bindVertexArray(this.tramArray);
      for (const { x, y, z, angle, length, color } of this.trams) {
        const lifted = Float32Array.from(this.matrix);
        for (let i = 0; i < 4; i += 1) lifted[12 + i] += lifted[8 + i] * z * view.tall;
        gl.uniformMatrix4fv(u.matrix, false, lifted);
        gl.uniform4f(u.pose, x, y, Math.sin(angle), Math.cos(angle));
        gl.uniform3f(u.size, length * view.tramScale, view.tramWidth * 1.5, view.tramWidth * 1.9);
        gl.uniform4f(u.paint, ...color, view.tramOpacity);
        gl.drawArrays(gl.TRIANGLES, 0, 36);
      }
    }
    gl.bindVertexArray(null);
  }

  /** Position à l'écran, en pixels, d'un point local ; `height` entre 0 et 1. */
  screen(x, y, height, { width, height: rows }) {
    const m = this.matrix;
    if (!m) return null;
    const z = height * this.view.tall;
    const at = (row) => m[row] * x + m[4 + row] * y + m[8 + row] * z + m[12 + row];
    const w = at(3);
    if (w <= 0) return null;
    return [((at(0) / w + 1) / 2) * width, ((1 - at(1) / w) / 2) * rows];
  }
}

const mix = (a, b, share) => a + (b - a) * share;

function resample(path) {
  const starts = [0];
  for (let i = 1; i < path.length; i += 1) {
    starts.push(starts[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  }
  const count = Math.max(6, Math.round(starts.at(-1) / POINT_EVERY_M));
  let from = 0;
  return Array.from({ length: count + 1 }, (_, i) => {
    const wanted = (starts.at(-1) * i) / count;
    while (from < path.length - 2 && starts[from + 1] < wanted) from += 1;
    const share = (wanted - starts[from]) / (starts[from + 1] - starts[from] || 1);
    return [0, 1].map((axis) => mix(path[from][axis], path[from + 1][axis], share));
  });
}

/** Matrice de la carte, ramenée à des mètres depuis l'origine pour garder la précision du GPU. */
function localMatrix(m, { x, y }, unit) {
  const result = new Float32Array(16);
  for (let row = 0; row < 4; row += 1) {
    result[row] = m[row] * unit;
    result[4 + row] = m[4 + row] * unit;
    result[8 + row] = m[8 + row] * unit;
    result[12 + row] = m[row] * x + m[4 + row] * y + m[12 + row];
  }
  return result;
}

function cube() {
  const box = [], side = [];
  for (const axis of [0, 1, 2]) {
    for (const sign of [-1, 1]) {
      for (const [a, b] of [[-1, -1], [1, -1], [-1, 1], [-1, 1], [1, -1], [1, 1]]) {
        const p = [0, 0, 0];
        p[axis] = sign;
        p[(axis + 1) % 3] = a;
        p[(axis + 2) % 3] = b;
        box.push(p[0] / 2, p[1] / 2, (p[2] + 1) / 2);
        side.push(...[0, 1, 2].map((i) => (i === axis ? sign : 0)));
      }
    }
  }
  return [new Float32Array(box), new Float32Array(side)];
}
