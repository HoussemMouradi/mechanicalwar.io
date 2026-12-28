const AXES = ['y', 'x', 'z'];
const HULL_AXES = [...AXES, 'right', 'rear'];
const EPS = 1e-7;

// A swept world-axis box against a yawed vehicle needs two additional
// separating axes. Its world-axis projections alone include empty corners.
function direction(axis, { cos, sin }) {
  if (axis === 'right') return [cos, -sin];
  if (axis === 'rear') return [sin, cos];
  return axis === 'x' ? [1, 0] : [0, 1];
}

const clamp = (n, limit) => Math.max(-limit, Math.min(limit, n));
const sign = n => Math.abs(n) < EPS ? 0 : Math.sign(n);

function hullContact(p, h, box, axis, t, depth) {
  const { cos, sin, hx, hz } = box.hull;
  const [dx, dz] = direction(axis, box.hull);
  const side = Math.sign((p.x - box.x) * dx + (p.z - box.z) * dz) || -Math.sign(p.vx * dx + p.vz * dz) || 1;
  const x = dx * side, z = dz * side;
  // Snap the incident corner to the supporting face of the chassis.
  // On a world-axis hit this is a bumper corner against the object's face.
  const px = p.x + p.vx * t - box.x - sign(x) * h.x;
  const pz = p.z + p.vz * t - box.z - sign(z) * h.z;
  const u = sign(x * cos - z * sin) * hx || clamp(px * cos - pz * sin, hx);
  const v = sign(x * sin + z * cos) * hz || clamp(px * sin + pz * cos, hz);
  const y = box.y + clamp(p.y + p.vy * t - box.y, box.hy);
  const point = [box.x + u * cos + v * sin, y, box.z - u * sin + v * cos];
  return { t, box, normal: { x, y: 0, z }, depth, point };
}

// Sweep the center through each collider expanded by the current half extents.
// Intersecting the time intervals avoids both tunneling and false hits
// from advancing one axis at a time past the corner of a divider.
export function firstContact(p, h, dt, colliders, bounds, prop = true) {
  let hit = null, first = dt;
  function plane(axis, side, position) {
    const gap = side * (p[axis] - position), speed = -side * p['v' + axis];
    if (gap >= 0 && speed <= 0) return;
    const t = gap < 0 ? 0 : gap / speed;
    if (t <= first) {
      first = t;
      hit = { t, axis, side, position };
    }
  }
  plane('y', 1, h.y);
  plane('x', 1, bounds.minX + h.x);
  plane('x', -1, bounds.maxX - h.x);
  plane('z', 1, bounds.minZ + h.z);
  plane('z', -1, bounds.maxZ - h.z);

  const dx = p.vx * first / 2, dy = p.vy * first / 2, dz = p.vz * first / 2;
  const x = p.x + dx, y = p.y + dy, z = p.z + dz;
  const hx = h.x + Math.abs(dx), hy = h.y + Math.abs(dy), hz = h.z + Math.abs(dz);
  boxes: for (const b of colliders) {
    if (prop && (b.noProps || (b.propId != null && b.propId === p.id))) continue;
    if (Math.abs(x - b.x) > hx + b.hx + EPS || Math.abs(y - b.y) > hy + b.hy + EPS ||
        Math.abs(z - b.z) > hz + b.hz + EPS) continue;
    let enter = -Infinity, exit = Infinity, closest = -Infinity, axis, shallow;
    for (const a of b.hull ? HULL_AXES : AXES) {
      let delta, size, v;
      if (a === 'right' || a === 'rear') {
        const [nx, nz] = direction(a, b.hull);
        delta = (b.x - p.x) * nx + (b.z - p.z) * nz;
        size = (a === 'right' ? b.hull.hx : b.hull.hz) + Math.abs(nx) * h.x + Math.abs(nz) * h.z;
        v = nx * p.vx + nz * p.vz;
        if (Math.abs(v) < EPS) v = 0;
      } else {
        delta = b[a] - p[a];
        size = b['h' + a] + h[a];
        v = p['v' + a];
      }
      const gap = Math.abs(delta) - size;
      if (gap > closest) { closest = gap; shallow = a; }
      if (!v) {
        if (gap >= -EPS) continue boxes; // Sliding flush across a seam.
        continue;
      }
      const support = Math.sign(v) * size, near = (delta - support) / v;
      if (near > enter) { enter = near; axis = a; }
      exit = Math.min(exit, (delta + support) / v);
      if (enter > first || exit <= Math.max(0, enter)) continue boxes;
    }
    // A rotating edge or moving vehicle may already overlap at t=0.
    // Separate on the shallowest axis without bouncing a departing object.
    if (closest < -EPS) axis = shallow;
    else if (enter < -EPS) continue;
    first = Math.max(0, enter);
    if (b.hull && axis !== 'y') {
      hit = hullContact(p, h, b, axis, first, Math.max(0, -closest));
      continue;
    }
    const side = Math.sign(p[axis] - b[axis]) || -Math.sign(p['v' + axis]) || 1;
    hit = { t: first, axis, side, position: b[axis] + side * (b['h' + axis] + h[axis]), box: b };
  }
  return hit;
}
