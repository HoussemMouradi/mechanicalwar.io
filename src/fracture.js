import * as THREE from 'three';
import { ConvexHull } from 'three/addons/math/ConvexHull.js';
import { ConvexPolyhedron, Vec3 } from 'cannon-es';

const { clamp } = THREE.MathUtils;

// Porous mortar and exposed aggregate, tiled at the same physical scale on
// chips, freshly cut faces and the chipped rim of a concrete impact.
function aggregate() {
  const rand = generator(42);
  const size = 128, data = new Uint8Array(size * size * 4);
  for (let i = 0; i < data.length; i += 4) {
    const value = 98 + 137 * rand();
    data.set([value, value, value, 255], i);
  }
  for (let i = 0; i < 510; i++) {
    const x = rand() * size, y = rand() * size, r = 0.55 + rand() * 2.4;
    const value = rand() < 0.54 ? 40 : 233;
    for (let j = Math.floor(y - r); j < y + r; j++) for (let k = Math.floor(x - r); k < x + r; k++) {
      if (Math.hypot(k - x, j - y) > r * (0.65 + 0.35 * rand())) continue;
      const offset = (((j + size) % size) * size + (k + size) % size) * 4;
      data.fill(value, offset, offset + 3);
    }
  }
  const map = new THREE.DataTexture(data, size, size);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.magFilter = THREE.LinearFilter;
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.needsUpdate = true;
  return map;
}
const grit = aggregate();
const stone = new THREE.MeshStandardMaterial({ roughness: 1, vertexColors: true, map: grit });
const timber = new THREE.MeshStandardMaterial({ color: 0xc89053, roughness: 0.89 });
const steel = new THREE.MeshStandardMaterial({ color: 0x687584, roughness: 0.53, metalness: 0.58 });
const vec = (x, y, z) => new THREE.Vector3(x, y, z);

// A local XY work plane on the largest face, with Z through the thickness.
// Use the actual struck face for shallow concrete chips, including end hits.
function frame(box, axis) {
  const size = vec(2 * box.hx, 2 * box.hy, 2 * box.hz);
  axis ??= size.toArray().indexOf(Math.min(size.x, size.y, size.z));
  const rotation = new THREE.Quaternion();
  if (axis === 0) rotation.setFromAxisAngle(vec(0, 1, 0), Math.PI / 2);
  if (axis === 1) rotation.setFromAxisAngle(vec(1, 0, 0), -Math.PI / 2);
  const center = vec(box.x, box.y, box.z);
  const inverse = rotation.clone().invert();
  const local = point => vec(...point).sub(center).applyQuaternion(inverse);
  size.applyQuaternion(inverse);
  return { center, rotation, local, w: Math.abs(size.x), h: Math.abs(size.y), t: Math.abs(size.z) };
}

function generator(id) {
  let state = (id + 1) * 123457;
  return () => {
    state = Math.imul(1664525, state) + 1013904223 >>> 0;
    return state / 4294967296;
  };
}

// Clip a convex polygon against the perpendicular bisector of two seeds.
// Each cell shares its cut with its neighbour, including on narrow jambs.
function bisect(poly, a, b) {
  const mid = a.clone().lerp(b, 0.5), normal = b.clone().sub(a);
  const side = p => normal.dot(p) - normal.dot(mid);
  const result = [];
  let prev = poly.at(-1), d = side(prev);
  for (const p of poly) {
    const next = side(p);
    if (d * next < 0) result.push(prev.clone().lerp(p, d / (d - next)));
    if (next <= 0) result.push(p);
    prev = p;
    d = next;
  }
  return result;
}

function sheetHull(points) {
  const faces = new ConvexHull().setFromPoints(points).faces;
  const vertices = [], indices = [];
  for (const { edge } of faces) {
    const face = [edge.tail().point, edge.head().point, edge.next.head().point];
    indices.push(face.map(p => {
      const i = vertices.indexOf(p);
      return i < 0 ? vertices.push(p) - 1 : i;
    }));
  }
  // The solver expects the origin inside the hull, including very asymmetric cuts.
  const center = vertices.reduce((c, v) => c.add(v), vec()).divideScalar(vertices.length);
  const body = vertices.map(p => new Vec3(p.x - center.x, p.y - center.y, p.z - center.z));
  return { shape: new ConvexPolyhedron({ vertices: body, faces: indices }), center };
}

// Retain the cell outline for collision, but leave the chipped bevels out of
// the solver. Each extra edge multiplies separating-axis tests on contact.
function prism(cell, middle, t) {
  const n = cell.length;
  const ring = cell.map((_, i) => i);
  const area = THREE.ShapeUtils.area(cell);
  if (area < 0) ring.reverse();
  const vertices = [], faces = [ring.slice().reverse(), ring.map(i => i + n)];
  for (const z of [-0.47 * t, 0.47 * t]) {
    for (const p of cell) vertices.push(new Vec3((p.x - middle.x) * 0.91, (p.y - middle.y) * 0.91, z));
  }
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    faces.push([a, b, b + n, a + n]);
  }
  return { shape: new ConvexPolyhedron({ vertices, faces }), volume: Math.abs(area) * t * 0.78 };
}

function fragment(cell, panel, box, rand) {
  const { finish, kind } = box;
  const wood = kind === 'wood';
  const { w, h, t } = panel;
  const middle = cell.reduce((c, p) => c.add(p), new THREE.Vector2()).divideScalar(cell.length);
  const points = [];
  for (const p of cell) {
    if (wood) {
      points.push(vec(p.x, p.y, -0.49 * t), vec(p.x, p.y, 0.49 * t));
      continue;
    }
    // A rough ridge between two chipped edges exposes the aggregate.
    for (const side of [-1, 0, 1]) {
      const inset = side ? 0.05 + rand() * 0.28 : 0.018;
      const q = p.clone().lerp(middle, inset);
      points.push(vec(q.x, q.y, t * (side ? 0.49 * side : rand() * 0.45 - 0.225)));
    }
  }
  const { shape, volume } = prism(cell, middle, t);
  const center = vec(middle.x, middle.y, 0);
  const position = [], uv = [], color = [];
  const geo = new THREE.BufferGeometry();
  const tile = finish?.userData.meters;
  // Preserve the source texture across the original faces. Newly exposed
  // facets show unpainted aggregate or the bare wood inside a board.
  const caps = [], edges = [];
  for (const face of new ConvexHull().setFromPoints(points).faces) {
    if (Math.abs(face.normal.z) > 0.99999) caps.push(face);
    else edges.push(face);
  }
  for (const [order, face] of [...caps, ...edges].entries()) {
    const shade = 0.22 + rand() * 0.19;
    const n = face.normal;
    const [u, v] = Math.abs(n.y) > Math.max(Math.abs(n.x), Math.abs(n.z)) ? ['x', 'z']
      : Math.abs(n.x) > Math.abs(n.z) ? ['z', 'y'] : ['x', 'y'];
    const cap = order < caps.length;
    const { edge } = face;
    for (const p of [edge.tail().point, edge.head().point, edge.next.head().point]) {
      position.push(p.x - center.x, p.y - center.y, p.z - center.z);
      if (cap) uv.push((p.x * Math.sign(p.z) + w / 2) / (tile || w), (p.y + h / 2) / (tile || h));
      else uv.push(p[u] * 1.8, p[v] * 1.8);
      const light = cap ? 0.91 : shade * (0.75 + 0.36 * rand());
      color.push(light, light * 0.97, light * 0.91);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(position, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(color, 3));
  geo.addGroup(0, 3 * caps.length, 0);
  geo.addGroup(3 * caps.length, 3 * edges.length, 1);
  geo.computeVertexNormals();
  const inside = wood ? timber : stone;
  const mesh = new THREE.Mesh(geo, [finish || inside, inside]);
  mesh.name = kind;
  mesh.quaternion.copy(panel.rotation);
  const pos = center.applyQuaternion(panel.rotation).add(panel.center);
  return { mesh, pos, shape, mass: clamp(volume * (wood ? 510 : 2200), 2, 440) };
}

export function fractureConcrete(box, impact, marks = []) {
  const panel = frame(box);
  const { w, h, local } = panel;
  const hit = local(impact.point);
  const faults = [hit, ...marks.map(hit => local(hit.point))];
  const rand = generator(box.id);
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => new THREE.Vector2(x * w / 2, y * h / 2));
  const sites = [];
  // Harder blows create a denser cluster of small fragments at the strike.
  const count = clamp(Math.ceil(5 + 2.1 * w * h + impact.force * 5), 6, 21);
  for (let i = 0; i < count; i++) {
    const r = i < count / 3 ? 0.15 + rand() * 0.31 : 1;
    const p = new THREE.Vector2((rand() - 0.5) * w, (rand() - 0.5) * h);
    p.lerp(faults[i % faults.length], 1 - r).clamp(corners[0], corners[2]);
    if (sites.every(q => p.distanceTo(q) > 0.055)) sites.push(p);
  }
  return sites.map(a => {
    let cell = corners;
    for (const b of sites) if (a !== b) cell = bisect(cell, a, b);
    return fragment(cell, panel, box, rand);
  });
}

// Split along the grain. Stagger the ends of the split through the strike
// and shed boards from both faces of a hollow crate.
export function splitTimber(box, impact) {
  const panel = frame(box);
  const { w, h, t, rotation, center } = panel;
  const rand = generator(box.id);
  const hit = panel.local(impact.point);
  const upright = h > w;
  const length = Math.max(w, h), width = Math.min(w, h);
  const strips = clamp(Math.ceil(width / 0.29), 2, 4);
  const split = clamp(upright ? hit.y : hit.x, -length * 0.26, length * 0.26);
  const point = (u, v) => upright ? new THREE.Vector2(v, u) : new THREE.Vector2(u, v);
  const pieces = [];
  for (const face of t > 0.21 ? [-1, 1] : [0]) {
    const depth = Math.min(0.088, t);
    const offset = vec(0, 0, face * (t - depth) / 2).applyQuaternion(rotation);
    const layer = { ...panel, center: offset.add(center), t: depth };
    for (let i = 0; i < strips; i++) {
      const a = width * (i / strips - 0.49), b = width * ((i + 1) / strips - 0.51);
      const cut = split + (rand() - 0.5) * length * 0.18;
      const slope = (rand() - 0.5) * length * 0.18;
      for (const end of [-1, 1]) {
        const edge = end * length * 0.495;
        const cell = [point(edge, a), point(edge, b), point(cut + slope, b), point(cut - slope, a)];
        pieces.push(fragment(cell, layer, box, rand));
      }
    }
  }
  return pieces;
}

// Steel yields in one continuous skin. A through-fold shortens the sheet
// across a diagonal hinge, while the individual strike sites stay indented.
function sheet(panel, finish, marks, failure = 0) {
  const { w, h, t, local } = panel;
  const geo = new THREE.BoxGeometry(w, h, t, clamp(Math.ceil(w * 9), 6, 48), clamp(Math.ceil(h * 9), 6, 48), 1);
  const { position: p, uv } = geo.attributes;
  const tile = finish?.userData.meters;
  const hits = marks.map(mark => ({ p: local(mark.point), depth: mark.amount }));
  const last = hits.at(-1).p;
  const sign = Math.sign(last.z) || 1;
  const vertical = h > 0.73 * w, length = vertical ? h : w;
  const hinge = clamp(vertical ? last.y : last.x, -0.25 * length, 0.25 * length);
  const angle = (0.74 + failure * 0.27) * Math.min(1, failure * 2);
  const width = vertical ? w : h;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    // Sample just the edge of the finish on the narrow cut faces.
    const nx = geo.attributes.normal.getX(i), ny = geo.attributes.normal.getY(i);
    const a = nx ? t : w, b = ny ? t : h;
    uv.setXY(i, uv.getX(i) * a / (tile || w), uv.getY(i) * b / (tile || h));
    const across = vertical ? x : y;
    const along = vertical ? y : x;
    const seam = hinge + 0.15 * across + 0.055 * Math.sin(4 * across);
    const delta = along - seam;
    const crease = Math.max(0, 1 - Math.abs(delta) / (length * 0.31));
    let dent = 0;
    for (const hit of hits) {
      const dx = x - hit.p.x, dy = y - hit.p.y;
      const r = Math.hypot(dx, dy) / (0.25 + 0.79 * hit.depth);
      const ridge = Math.abs(0.72 * dx + dy) + 0.36 * Math.abs(dx - dy);
      dent += (Math.sign(hit.p.z) || 1) * hit.depth * Math.max(0, 1 - r) ** 2 *
        (0.39 + 0.16 * Math.cos(19 * ridge));
    }
    dent = clamp(dent, -0.5, 0.5);
    const fold = sign * (Math.abs(delta) - length * 0.35) * Math.sin(angle);
    const pleat = crease * Math.sin(13 * along + 5 * across) * Math.min(0.11, 0.2 * width) * failure;
    const u = seam + delta * Math.cos(angle) - sign * Math.sign(delta) * z * Math.sin(angle);
    const v = across * (1 - failure * (0.11 + 0.14 * crease));
    const rib = t < 0.4 ? 0.024 * Math.cos(23 * across) : 0;
    const depth = z * Math.cos(angle) * (1 - 0.68 * failure);
    p.setXYZ(i, vertical ? v : u, vertical ? u : v, fold + pleat + depth - dent + rib);
  }
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, finish || steel);
  mesh.castShadow = mesh.receiveShadow = true;
  mesh.position.copy(panel.center);
  mesh.quaternion.copy(panel.rotation);
  mesh.name = 'steel';
  return mesh;
}

export function buckleSteel(box, impact, marks = []) {
  const panel = frame(box);
  const { w, h, t } = panel;
  const failure = clamp(0.54 + impact.force * 0.35, 0.54, 1.18);
  const mesh = sheet(panel, box.finish, [...marks, impact], failure);
  // Support the bent profile at the ends and around its hinge. Avoid
  // putting hundreds of cosmetic corrugations in the contact solver.
  const geo = mesh.geometry, p = geo.attributes.position;
  const { widthSegments: cols, heightSegments: rows } = geo.parameters;
  const points = [];
  // BoxGeometry stores the +Z and -Z grids last.
  for (let side = 0; side < 2; side++) {
    const start = p.count - (side + 1) * (cols + 1) * (rows + 1);
    for (const i of [0, 0.5, 1]) for (const j of [0, 0.5, 1]) {
      const index = start + Math.round(i * rows) * (cols + 1) + Math.round(j * cols);
      points.push(vec().fromBufferAttribute(p, index));
    }
  }
  const { shape, center } = sheetHull(points);
  geo.translate(-center.x, -center.y, -center.z);
  const start = sheet(panel, box.finish, marks.length ? marks : [{ ...impact, amount: 0 }]);
  start.geometry.translate(-center.x, -center.y, -center.z);
  const from = start.geometry.attributes.position.array;
  const to = p.array;
  p.array = from;
  start.geometry.dispose();
  const pos = center.applyQuaternion(panel.rotation).add(panel.center);
  return { mesh, pos, shape, fold: { to, remaining: 0.23 }, mass: clamp(w * h * Math.min(t, 0.055) * 175, 4, 170) };
}

// Tapered, branching cracks and a chipped rim on the impacted face only.
function cracks(box, marks) {
  const positions = [], colors = [], uv = [];
  function vertex(p, light) {
    positions.push(p.x, p.y, p.z);
    uv.push((p.x + p.z) * 2.4, (p.y - p.z) * 2.4);
    colors.push(light, light * 0.96, light * 0.9);
  }
  for (const { point, face, amount } of marks) {
    const { rotation, local, w, h, t } = frame(box, Math.abs(face) - 1);
    const hit = local(point), side = Math.sign(face);
    const rand = generator(box.id + Math.round((hit.x + hit.y) * 80));
    const radius = 0.03 + 0.107 * amount;
    const at = (x, y, depth = 0) => vec(clamp(x, -w / 2, w / 2), clamp(y, -h / 2, h / 2),
      side * (t / 2 + 0.004 + depth)).applyQuaternion(rotation);
    const center = at(hit.x - radius * 0.18, hit.y + radius * 0.19);
    const ring = [];
    for (let i = 0; i < 16; i++) {
      const a = i * Math.PI / 8;
      const r = radius * (0.48 + rand() * 0.89);
      const dx = Math.cos(a) * r, dy = Math.sin(a) * r;
      ring.push([at(hit.x + dx, hit.y + dy, 0.009 * rand()), at(hit.x + dx * 1.56, hit.y + dy * 1.56)]);
    }
    for (let i = 0; i < ring.length; i++) {
      const [a, b] = ring[i], [c, d] = ring[(i + 1) % ring.length];
      const tone = 0.052 + rand() * 0.155;
      vertex(center, 0.025); vertex(a, tone); vertex(c, tone);
      vertex(a, tone); vertex(b, 0.21 + tone); vertex(d, 0.36);
      vertex(a, tone); vertex(c, 0.26); vertex(d, 0.46);
    }
    function branch(x, y, angle, steps, width) {
      const step = radius * (0.56 + rand() * 0.56);
      let a = at(x, y), b = at(x + width, y + width);
      for (let i = steps; i > 0; i--) {
        const dir = angle + rand() - 0.5;
        x += Math.cos(dir) * step;
        y += Math.sin(dir) * step;
        if (Math.abs(x) >= w / 2 || Math.abs(y) >= h / 2) break;
        const r = width * i / steps;
        const c = at(x, y), d = at(x - Math.sin(dir) * r, y + Math.cos(dir) * r);
        for (const v of [a, b, c, c, b, d]) vertex(v, 0.023);
        if (i === 5) branch(x, y, dir + 1.02, 4, width * 0.54);
        a = c; b = d;
      }
    }
    for (let i = 0; i < 8; i++) branch(hit.x, hit.y, i * Math.PI / 4 + rand() * 0.6,
      Math.ceil(3 + (5 + rand() * 7) * amount), 0.008 + 0.018 * amount);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  const mesh = new THREE.Mesh(geo, crackFinish);
  mesh.name = 'spall';
  mesh.position.set(box.x, box.y, box.z);
  return mesh;
}

const crackFinish = new THREE.MeshBasicMaterial({ vertexColors: true, map: grit, side: THREE.DoubleSide });

export function damagedSurface(box, marks) {
  return box.kind === 'concrete' ? cracks(box, marks) : sheet(frame(box), box.finish, marks);
}

// Keep a torn edge at the floor and where a breach meets an intact wall.
// Rebuild from live neighbours so a wider breach never leaves floating seams.
export function breachEdges(parts, broken) {
  const positions = [], colors = [], uv = [];
  function vertex(p, shade) {
    positions.push(p.x, p.y, p.z);
    colors.push(shade, shade * 0.96, shade * 0.88);
    uv.push((p.x + p.z) * 1.9, (p.y - p.z) * 1.9);
  }
  for (const id of broken) {
    const box = parts[id];
    if (box?.kind !== 'concrete' || box.hy <= Math.min(box.hx, box.hz)) continue;
    const { w, h, t, center, rotation } = frame(box);
    const rand = generator(id);
    function strip(side, start, end) {
      const count = Math.ceil((end - start) * 9);
      const at = (u, depth, z) => {
        const p = side ? vec(side * (w / 2 - depth), u, z) : vec(u, -h / 2 + depth, z);
        return p.applyQuaternion(rotation).add(center);
      };
      let prev;
      for (let i = 0; i <= count; i++) {
        const u = start + (end - start) * i / count;
        const depth = Math.min(t * 0.72, 0.15) * (0.08 + rand() ** 1.4);
        const row = [at(u, 0, -t / 2), at(u, depth, (rand() - 0.5) * t * 0.67), at(u, 0, t / 2)];
        if (prev) for (let j = 0; j < 2; j++) {
          for (const p of [prev[j], row[j], row[j + 1], prev[j], row[j + 1], prev[j + 1]]) vertex(p, 0.21 + rand() * 0.21);
        }
        prev = row;
      }
    }
    if (Math.abs(box.y - h / 2) < 0.01) strip(0, -w / 2, w / 2);
    const axis = box.hx > box.hz ? 'x' : 'z', cross = axis === 'x' ? 'z' : 'x';
    for (const other of parts) {
      if (other.kind !== 'concrete' || broken.has(other.id) || Math.abs(other[cross] - box[cross]) > 0.01) continue;
      const dx = other[axis] - box[axis];
      if (Math.abs(Math.abs(dx) - w / 2 - other['h' + axis]) > 0.01) continue;
      const start = Math.max(-h / 2, other.y - other.hy - box.y);
      const end = Math.min(h / 2, other.y + other.hy - box.y);
      if (end > start) strip(Math.sign(dx) * (axis === 'x' ? 1 : -1), start, end);
    }
  }
  if (!positions.length) return;
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  const mesh = new THREE.Mesh(geo, rimFinish);
  mesh.receiveShadow = true;
  return mesh;
}

const rimFinish = new THREE.MeshStandardMaterial({ vertexColors: true, map: grit, roughness: 1, side: THREE.DoubleSide });
