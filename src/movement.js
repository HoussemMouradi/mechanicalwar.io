// Upright cylinder, dimensions in metres. Vehicle hulls use the same local
// axes as driving.js. Static cover and the remaining pieces of it use zero yaw.
export const STAND_H = 1.8, CROUCH_H = 1.25, RUN_SPEED = 6;
const RADIUS = 0.3, STEP = 0.36, JUMP = 6.6, GRAVITY = 20, EPS = 1e-6;

function inside(c, x, z) {
  const b = c.hull || c;
  const cos = b.cos ?? 1, sin = b.sin ?? 0;
  const dx = x - c.x, dz = z - c.z;
  const u = Math.max(0, Math.abs(dx * cos - dz * sin) - b.hx);
  const v = Math.max(0, Math.abs(dx * sin + dz * cos) - b.hz);
  return u * u + v * v < (RADIUS - EPS) ** 2;
}

export function overlap(colliders, x, y, z, h) {
  for (const c of colliders) {
    if (Math.abs(x - c.x) >= RADIUS + c.hx || Math.abs(z - c.z) >= RADIUS + c.hz ||
        y >= c.y + c.hy - EPS || y + h <= c.y - c.hy + EPS) continue;
    if (inside(c, x, z)) return c;
  }
  return null;
}

// Sweep against the rectangle expanded by the player's radius. A face hit
// needs only slab entry time. In the corner regions the boundary is a circle.
function sideHit(c, p, dx, dz) {
  const b = c.hull || c;
  const cos = b.cos ?? 1, sin = b.sin ?? 0;
  const x = (p.x - c.x) * cos - (p.z - c.z) * sin;
  const z = (p.x - c.x) * sin + (p.z - c.z) * cos;
  const u = dx * cos - dz * sin, v = dx * sin + dz * cos;
  const tx = u ? (-Math.sign(u) * (b.hx + RADIUS) - x) / u : -Infinity;
  const tz = v ? (-Math.sign(v) * (b.hz + RADIUS) - z) / v : -Infinity;
  let t = Math.max(0, tx, tz);
  if (t > 1) return null;
  const ax = x + u * t, az = z + v * t;
  const sx = Math.sign(ax) || 1, sz = Math.sign(az) || 1;
  let rx = Math.abs(ax) - b.hx, rz = Math.abs(az) - b.hz;
  if (rx > RADIUS + EPS || rz > RADIUS + EPS) return null;

  let nx, nz, depth;
  if (rx > 0 && rz > 0) {
    const d2 = rx * rx + rz * rz;
    if (d2 > RADIUS * RADIUS) {
      const a = u * u + v * v, dot = sx * rx * u + sz * rz * v;
      const disc = dot * dot - a * (d2 - RADIUS * RADIUS);
      if (dot >= 0 || disc <= 0) return null;
      const advance = (-dot - Math.sqrt(disc)) / a;
      t += advance;
      if (t > 1) return null;
      rx += sx * u * advance;
      rz += sz * v * advance;
    }
    const d = Math.hypot(rx, rz);
    nx = sx * rx / d;
    nz = sz * rz / d;
    depth = RADIUS - d;
  } else {
    // A new vehicle snapshot or a resting prop can start inside the player.
    nx = rx > rz ? sx : 0;
    nz = rx > rz ? 0 : sz;
    depth = RADIUS - Math.max(rx, rz);
  }
  if (depth <= EPS && u * nx + v * nz >= -1e-10) return null;
  return { t, c, nx: nx * cos + nz * sin, nz: nz * cos - nx * sin, depth };
}

function firstHit(boxes, p, h, dx, dy, dz) {
  let hit = dy < 0 && p.y + dy <= 0 ? { t: -p.y / dy, y: 0 } : null;
  for (const c of boxes) {
    if (Math.abs(p.x - c.x) > c.hx + RADIUS + Math.abs(dx) ||
        Math.abs(p.z - c.z) > c.hz + RADIUS + Math.abs(dz)) continue;
    const top = c.y + c.hy, under = c.y - c.hy - h;
    if (p.y + Math.min(0, dy) > top || p.y + Math.max(0, dy) < under) continue;

    // Test feet and head at the crossing time, even for thin shelves.
    const y = dy < 0 ? top : under;
    const t = dy ? (y - p.y) / dy : Infinity;
    if (t >= 0 && t <= (hit?.t ?? 1) && inside(c, p.x + t * dx, p.z + t * dz)) hit = { t, y };
    const side = sideHit(c, p, dx, dz);
    if (!side || side.t > (hit?.t ?? 1)) continue;
    const feet = p.y + side.t * dy;
    if (feet < top - EPS && feet > under + EPS) hit = side;
  }
  return hit;
}

function steer(m, wish, speed, dt) {
  const v = m.vel;
  if (m.onGround) {
    // Cap traction so a lateral blast can skid the player across the floor.
    const x = wish.x * speed - v.x, z = wish.z * speed - v.z;
    const rate = wish.x || wish.z ? 13 : 11;
    const amount = Math.min(-Math.expm1(-rate * dt), 55 * dt / (Math.hypot(x, z) || 1));
    v.x += x * amount;
    v.z += z * amount;
  } else {
    // Air steering can redirect a launch, but cannot accelerate past its speed.
    const limit = Math.max(speed, Math.hypot(v.x, v.z));
    v.x += wish.x * speed * 2.2 * dt;
    v.z += wish.z * speed * 2.2 * dt;
    const current = Math.hypot(v.x, v.z);
    if (current > limit) { v.x *= limit / current; v.z *= limit / current; }
  }
}

function advance(m, boxes, h, dt, impact) {
  const { pos: p, vel: v } = m;
  const walking = m.onGround && v.y <= 0, startY = p.y;
  let remaining = dt;
  v.y -= GRAVITY * dt / 2;
  // Consume the remaining time along the tangent after each contact. Bound
  // iterations for tight wedges and overlapping snapshots of moving objects.
  for (let i = 0; i < 6 && remaining > 0; i++) {
    const dx = v.x * remaining, dy = v.y * remaining, dz = v.z * remaining;
    const hit = firstHit(boxes, p, h, dx, dy, dz);
    const t = hit?.t ?? 1;
    p.x += dx * t;
    p.y += dy * t;
    p.z += dz * t;
    if (!hit) break;
    remaining *= 1 - t;
    if (hit.y != null) {
      impact.landing = Math.max(impact.landing, -v.y);
      impact.slam = Math.max(impact.slam, v.y);
      p.y = hit.y;
      v.y = 0;
      continue;
    }
    const { c, nx, nz, depth } = hit;
    const top = c.y + c.hy;
    // Check both the lift and the leading edge at the new height before
    // stepping. A low roof must block the step even when the floor fits.
    if (walking && top > p.y && top - startY <= STEP + EPS &&
        !overlap(boxes, p.x, top, p.z, h) &&
        !overlap(boxes, p.x - nx * 0.001, top, p.z - nz * 0.001, h)) {
      p.y = top;
      continue;
    }
    const push = Math.max(0, depth) + EPS;
    p.x += nx * push;
    p.z += nz * push;
    const inward = Math.min(0, v.x * nx + v.z * nz);
    impact.slam = Math.max(impact.slam, -inward);
    v.x -= nx * inward;
    v.z -= nz * inward;
  }

  // Follow small downward steps. Recheck support at the final position so a
  // vanished desk or a jump from its edge releases the player immediately.
  let floor = 0;
  for (const c of boxes) {
    const top = c.y + c.hy;
    if (top > floor && top <= p.y + EPS && inside(c, p.x, p.z)) floor = top;
  }
  m.onGround = v.y <= 0 && p.y - floor <= (walking ? STEP : 0) + EPS;
  if (m.onGround) { p.y = floor; v.y = 0; }
  else v.y -= GRAVITY * dt / 2;
}

export function stepPlayer(m, world, wish, speed, jump, dt) {
  const { pos: p, vel: v } = m;
  const h = m.crouching ? CROUCH_H : STAND_H;
  // Query dynamic cover once per frame. Include room to escape a moving hull.
  const reach = RADIUS + Math.max(speed, Math.hypot(v.x, v.z)) * dt + 2;
  const boxes = [];
  for (const c of world.colliders) {
    if (Math.abs(p.x - c.x) <= reach + c.hx && Math.abs(p.z - c.z) <= reach + c.hz) boxes.push(c);
  }
  const steps = Math.ceil(dt * 120);
  const impact = { landing: 0, slam: 0 };
  for (let i = 0; i < steps; i++) {
    const tick = dt / steps;
    steer(m, wish, speed, tick);
    // Allow a late jump from a ledge without adding a second jump to a launch.
    if (m.onGround) m.jumpGrace = 0.065;
    else m.jumpGrace = v.y > 0 ? 0 : Math.max(0, (m.jumpGrace || 0) - tick);
    if (jump && m.jumpGrace > 0) {
      v.y = JUMP;
      m.onGround = false;
      m.jumpGrace = 0;
      jump = false;
    }
    advance(m, boxes, h, tick, impact);
    const b = world.bounds;
    if (p.x < b.minX + 0.5) { p.x = b.minX + 0.5; v.x = Math.max(0, v.x); }
    if (p.x > b.maxX - 0.5) { p.x = b.maxX - 0.5; v.x = Math.min(0, v.x); }
    if (p.z < b.minZ + 0.5) { p.z = b.minZ + 0.5; v.z = Math.max(0, v.z); }
    if (p.z > b.maxZ - 0.5) { p.z = b.maxZ - 0.5; v.z = Math.min(0, v.z); }
  }
  return impact;
}
