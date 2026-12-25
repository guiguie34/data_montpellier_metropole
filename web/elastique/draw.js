// Dessin de la feuille : le sol teinté par tranches de dix minutes, puis tous les traits de la
// ville. La déformation tient dans une seule texture, lue par chaque sommet.
import { SHEET } from './sheet.js';

const PAINT = 1024 * 2; // côté de l'image des eaux et des bois
const PIECE_M = 160; // un long trait droit doit pouvoir se courber

const COMMON = `#version 300 es
precision highp float; precision highp sampler2D;
uniform sampler2D warp; uniform vec2 size; uniform vec4 view; uniform vec4 sheet;
vec3 warped(vec2 p) {
  vec2 at = clamp((p - sheet.xy) / sheet.z, vec2(0.0), size - 1.001);
  ivec2 i = ivec2(at); vec2 f = fract(at);
  return mix(mix(texelFetch(warp, i, 0).xyz, texelFetch(warp, i + ivec2(1, 0), 0).xyz, f.x),
    mix(texelFetch(warp, i + ivec2(0, 1), 0).xyz, texelFetch(warp, i + 1, 0).xyz, f.x), f.y);
}
vec2 pixel(vec2 p) { return (p - view.xy) * view.z; } // depuis le centre de l'écran
`;
const RAMP = `
uniform vec3 ramp[8];
vec3 band(float time) { return ramp[int(clamp(floor(time / 10.0), 0.0, 7.0))]; }
`;
const GROUND_VERTEX = `${COMMON}
uniform vec2 screen; out vec2 place; out vec2 drawn; out float real;
void main() {
  ivec2 i = ivec2(gl_VertexID % int(size.x), gl_VertexID / int(size.x));
  vec3 p = texelFetch(warp, i, 0).xyz;
  place = vec2(i) * sheet.z; drawn = p.xy; real = p.z;
  gl_Position = vec4(pixel(p.xy) / screen * vec2(2.0, -2.0), 0.0, 1.0);
}`;
const GROUND_FRAGMENT = `#version 300 es
precision highp float;
${RAMP}
uniform sampler2D nature; uniform vec2 extent; uniform vec3 ink;
uniform vec4 origin; // position, mètres par minute, part d'élastique
in vec2 place; in vec2 drawn; in float real; out vec4 color;
void main() {
  // Sur la feuille étirée, la distance au départ est le temps : les anneaux sont de vrais cercles.
  float time = mix(real, distance(drawn, origin.xy) / origin.z, origin.w);
  vec4 what = texture(nature, place / extent);
  float edge = fwidth(time);
  float x = time / 10.0;
  vec3 paint = band(time);
  paint *= 1.0 - 0.07 * what.g;
  paint = mix(paint, mix(paint, ink, 0.42), what.b);
  float gap = abs(fract(x + 0.5) - 0.5) * 10.0 / max(edge, 1e-4);
  if (time > 5.0 && time < 75.0) paint = mix(paint, ink, 0.75 * (1.0 - smoothstep(0.4, 1.3, gap)));
  vec2 km = place / 1000.0;
  vec2 line = abs(fract(km + 0.5) - 0.5) / max(fwidth(km), vec2(1e-5));
  paint = mix(paint, vec3(1.0), 0.3 * (1.0 - smoothstep(0.2, 1.1, min(line.x, line.y))));
  color = vec4(paint, 1.0);
}`;
const LINE_VERTEX = `${COMMON}
uniform vec2 screen; uniform float width; uniform bool placed; // déjà à leur place dessinée
in vec4 ends; out vec2 along; out float span; out float time;
void main() {
  vec3 a = placed ? vec3(ends.xy, 0.0) : warped(ends.xy), b = placed ? vec3(ends.zw, 0.0) : warped(ends.zw);
  vec2 p = pixel(a.xy), q = pixel(b.xy);
  span = distance(p, q);
  vec2 way = span > 1e-3 ? (q - p) / span : vec2(1.0, 0.0);
  float reach = width * 0.5 + 1.0;
  vec2 corner = vec2(gl_VertexID & 1, gl_VertexID >> 1);
  along = vec2(mix(-reach, span + reach, corner.x), mix(-reach, reach, corner.y));
  time = mix(a.z, b.z, corner.x);
  vec2 at = p + way * along.x + vec2(-way.y, way.x) * along.y;
  gl_Position = vec4(at / screen * vec2(2.0, -2.0), 0.0, 1.0);
}`;
const LINE_FRAGMENT = `#version 300 es
precision highp float;
${RAMP}
uniform float width; uniform vec4 paint; // paint.a : part de la couleur propre, sinon celle du sol
uniform float strength;
in vec2 along; in float span; in float time; out vec4 color;
void main() {
  float gap = length(vec2(along.x - clamp(along.x, 0.0, span), along.y));
  float cover = clamp(width * 0.5 + 0.5 - gap, 0.0, 1.0) * strength;
  if (cover < 0.01) discard;
  color = vec4(mix(mix(band(time), paint.rgb, 0.5), paint.rgb, paint.a), cover);
}`;

function program(gl, vertex, fragment) {
  const id = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(id, shader);
  }
  gl.linkProgram(id);
  if (!gl.getProgramParameter(id, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(id));
  const uniform = {};
  for (let i = gl.getProgramParameter(id, gl.ACTIVE_UNIFORMS) - 1; i >= 0; i -= 1) {
    const { name } = gl.getActiveUniform(id, i);
    uniform[name.replace('[0]', '')] = gl.getUniformLocation(id, name);
  }
  return { id, uniform };
}

/** Points d'un tracé codé en écarts : [x, y, dx, dy, …]. */
export function unfold(flat) {
  const points = [[flat[0], flat[1]]];
  for (let i = 2; i < flat.length; i += 2) {
    const [x, y] = points.at(-1);
    points.push([x + flat[i], y + flat[i + 1]]);
  }
  return points;
}

export function pieces(lines) {
  const ends = [];
  for (const points of lines) {
    for (let i = 1; i < points.length; i += 1) {
      const [[ax, ay], [bx, by]] = [points[i - 1], points[i]];
      const count = Math.max(1, Math.ceil(Math.hypot(bx - ax, by - ay) / PIECE_M));
      for (let k = 0; k < count; k += 1) {
        const at = (share) => [ax + (bx - ax) * share, ay + (by - ay) * share];
        ends.push(...at(k / count), ...at((k + 1) / count));
      }
    }
  }
  return new Float32Array(ends);
}

export class Drawing {
  constructor(canvas, sheet, city) {
    const gl = canvas.getContext('webgl2', { antialias: true, alpha: false });
    if (!gl) throw new Error('WebGL 2 indisponible');
    Object.assign(this, { canvas, gl, columns: sheet.columns, rows: sheet.rows });
    this.ground = program(gl, GROUND_VERTEX, GROUND_FRAGMENT);
    this.line = program(gl, LINE_VERTEX, LINE_FRAGMENT);

    this.warp = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.warp);
    gl.texStorage2D(gl.TEXTURE_2D, 1, gl.RGBA32F, sheet.columns, sheet.rows);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);

    this.nature = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, this.nature);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, this.paintNature(city));
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

    const triangles = [];
    for (let row = 0; row < sheet.rows - 1; row += 1) {
      for (let column = 0; column < sheet.columns - 1; column += 1) {
        const n = row * sheet.columns + column;
        triangles.push(n, n + 1, n + sheet.columns, n + 1, n + sheet.columns + 1, n + sheet.columns);
      }
    }
    this.mesh = gl.createVertexArray();
    gl.bindVertexArray(this.mesh);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint32Array(triangles), gl.STATIC_DRAW);
    this.triangles = triangles.length;
    gl.bindVertexArray(null);
    this.route = this.lines();
  }

  /** Eaux en bleu, bois en vert : l'image ne sert que de masque. */
  paintNature({ water, green }) {
    const canvas = Object.assign(document.createElement('canvas'), { width: PAINT, height: PAINT });
    const pen = canvas.getContext('2d');
    pen.fillRect(0, 0, PAINT, PAINT);
    pen.globalCompositeOperation = 'lighter';
    const width = (this.columns - 1) * SHEET.step;
    const height = (this.rows - 1) * SHEET.step;
    pen.setTransform(PAINT / width, 0, 0, PAINT / height, (-SHEET.west * PAINT) / width, (-SHEET.north * PAINT) / height);
    for (const [shapes, color] of [[green, '#00ff00'], [water, '#0000ff']]) {
      pen.beginPath();
      for (const shape of shapes) {
        unfold(shape).forEach(([x, y], i) => (i ? pen.lineTo(x, y) : pen.moveTo(x, y)));
        pen.closePath();
      }
      pen.fillStyle = color;
      pen.fill();
    }
    return canvas;
  }

  lines(points = []) {
    const { gl } = this;
    const array = gl.createVertexArray();
    const buffer = gl.createBuffer();
    const at = gl.getAttribLocation(this.line.id, 'ends');
    gl.bindVertexArray(array);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.enableVertexAttribArray(at);
    gl.vertexAttribPointer(at, 4, gl.FLOAT, false, 0, 0);
    gl.vertexAttribDivisor(at, 1);
    gl.bindVertexArray(null);
    const result = { array, buffer, count: 0 };
    this.fill(result, pieces(points));
    return result;
  }

  /** `ends` : [x, y, x, y] de chaque trait. */
  fill(target, ends) {
    const { gl } = this;
    gl.bindBuffer(gl.ARRAY_BUFFER, target.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, ends, gl.DYNAMIC_DRAW);
    target.count = ends.length / 4;
  }

  setWarp(values) {
    const { gl } = this;
    gl.bindTexture(gl.TEXTURE_2D, this.warp);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, this.columns, this.rows, gl.RGBA, gl.FLOAT, values);
  }

  /** `strokes` : [{ lines, width, color, own, strength }], du dessous vers le dessus. */
  render({ x, y, scale, width, height, ratio }, origin, colors, strokes) {
    const { gl } = this;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(...colors.beyond, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.warp);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.nature);
    gl.activeTexture(gl.TEXTURE0);
    for (const { id, uniform: u } of [this.ground, this.line]) {
      gl.useProgram(id);
      gl.uniform1i(u.warp, 0);
      gl.uniform2f(u.size, this.columns, this.rows);
      gl.uniform4f(u.view, x, y, scale * ratio, 0);
      gl.uniform4f(u.sheet, SHEET.west, SHEET.north, SHEET.step, 0);
      gl.uniform2f(u.screen, width * ratio, height * ratio);
      gl.uniform3fv(u.ramp, colors.ramp.flat());
    }
    let u = this.ground.uniform;
    gl.useProgram(this.ground.id);
    gl.uniform1i(u.nature, 1);
    gl.uniform4f(u.origin, ...origin);
    gl.uniform2f(u.extent, (this.columns - 1) * SHEET.step, (this.rows - 1) * SHEET.step);
    gl.uniform3f(u.ink, ...colors.ink);
    gl.bindVertexArray(this.mesh);
    gl.drawElements(gl.TRIANGLES, this.triangles, gl.UNSIGNED_INT, 0);

    u = this.line.uniform;
    gl.useProgram(this.line.id);
    for (const { lines, width: thick, color, own = 1, strength = 1, placed = false } of strokes) {
      if (!lines.count || strength < 0.02) continue;
      gl.uniform1f(u.width, thick * ratio);
      gl.uniform4f(u.paint, ...color, own);
      gl.uniform1f(u.strength, strength);
      gl.uniform1i(u.placed, placed);
      gl.bindVertexArray(lines.array);
      gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, lines.count);
    }
    gl.bindVertexArray(null);
  }
}
