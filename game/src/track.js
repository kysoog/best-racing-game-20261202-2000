// The circuit: a closed spline through the control points, sampled into a
// banked road ribbon, plus everything that dresses it (kerbs, markings, the
// start gantry, barriers, sand and rock) and the lookup the cars use.
//
// Frame convention, shared with the cars: a heading theta points along
// forward = (cos theta, 0, sin theta) and the right hand side is
// right = (-sin theta, 0, cos theta).

import { CIRCUIT, PALETTE } from './config.js';
import { clamp, lerp, makeRandom } from './math.js';
import { MeshBuilder } from './mesh.js';
import { buildSignPanel } from './sign.js';

const SAND_LEVEL = -0.08;
// How far the tarmac has to clear the desert floor. The road rides on a
// verge that slopes down to the sand, so it never floats and the sand never
// draws over the tarmac.
const CLEARANCE = 0.35;

// The distance between two points.
function gap(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Round the corners of the control polygon. Each control point becomes an
// arc that runs tangent to the two straights meeting there. A circuit made
// of straights and arcs cannot fold back on itself the way a spline through
// unevenly spaced control points can.
function filletPolygon(points, radius) {
  const count = points.length;
  const out = [];
  for (let i = 0; i < count; i += 1) {
    const previous = points[(i - 1 + count) % count];
    const corner = points[i];
    const next = points[(i + 1) % count];
    const dx1 = previous[0] - corner[0];
    const dz1 = previous[2] - corner[2];
    const dx2 = next[0] - corner[0];
    const dz2 = next[2] - corner[2];
    const l1 = Math.hypot(dx1, dz1) || 1;
    const l2 = Math.hypot(dx2, dz2) || 1;
    const ux1 = dx1 / l1;
    const uz1 = dz1 / l1;
    const ux2 = dx2 / l2;
    const uz2 = dz2 / l2;
    const cosine = clamp(ux1 * ux2 + uz1 * uz2, -1, 1);
    const angle = Math.acos(cosine);
    // A corner that is nearly straight is left as it is.
    if (angle > Math.PI - 0.12) {
      out.push(corner);
      continue;
    }
    const half = (Math.PI - angle) / 2;
    const rise = Math.max(0.05, Math.tan(half));
    // The tangent points have to sit inside the two straights they join.
    const tangent = Math.min(radius * rise, 0.45 * l1, 0.45 * l2);
    const arcRadius = tangent / rise;
    // The centre of the arc sits on the bisector of the two edges.
    const bx = ux1 + ux2;
    const bz = uz1 + uz2;
    const bl = Math.hypot(bx, bz) || 1;
    const reach = arcRadius / Math.max(0.05, Math.sin(angle / 2));
    const cx = corner[0] + (bx / bl) * reach;
    const cz = corner[2] + (bz / bl) * reach;
    const sx = corner[0] + ux1 * tangent;
    const sz = corner[2] + uz1 * tangent;
    const ex = corner[0] + ux2 * tangent;
    const ez = corner[2] + uz2 * tangent;
    const start = Math.atan2(sz - cz, sx - cx);
    let sweep = Math.atan2(ez - cz, ex - cx) - start;
    while (sweep > Math.PI) sweep -= Math.PI * 2;
    while (sweep < -Math.PI) sweep += Math.PI * 2;
    const steps = Math.max(3, Math.ceil(Math.abs(sweep) * 8));
    for (let step = 0; step <= steps; step += 1) {
      const u = step / steps;
      const angle2 = start + sweep * u;
      out.push([
        cx + Math.cos(angle2) * arcRadius,
        lerp(previous[1], next[1], u),
        cz + Math.sin(angle2) * arcRadius,
      ]);
    }
  }
  return out;
}

// A closed polyline resampled at even spacing along its length.
function resample(points, count) {
  const n = points.length;
  const accumulated = [0];
  for (let i = 1; i < n; i += 1) accumulated.push(accumulated[i - 1] + gap(points[i - 1], points[i]));
  const closing = gap(points[n - 1], points[0]);
  const total = accumulated[n - 1] + closing;
  const out = [];
  let cursor = 0;
  for (let i = 0; i < count; i += 1) {
    const target = (i / count) * total;
    // The last stretch closes the loop, from the final point back to the first.
    if (target >= accumulated[n - 1]) {
      const f = (target - accumulated[n - 1]) / (closing || 1);
      const a = points[n - 1];
      const b = points[0];
      out.push([
        a[0] + (b[0] - a[0]) * f,
        a[1] + (b[1] - a[1]) * f,
        a[2] + (b[2] - a[2]) * f,
      ]);
      continue;
    }
    while (cursor < n - 2 && accumulated[cursor + 1] < target) cursor += 1;
    const a = points[cursor];
    const b = points[cursor + 1];
    const span = accumulated[cursor + 1] - accumulated[cursor];
    const f = span > 1e-9 ? Math.max(0, Math.min(1, (target - accumulated[cursor]) / span)) : 0;
    out.push([
      a[0] + (b[0] - a[0]) * f,
      a[1] + (b[1] - a[1]) * f,
      a[2] + (b[2] - a[2]) * f,
    ]);
  }
  return out;
}

// A blur around the closed loop: it takes the kinks out of the sampled
// spline, leaving the shape of the circuit alone.
function blur(points, sigma, passes) {
  const n = points.length;
  const radius = Math.ceil(sigma * 3);
  const kernel = [];
  let total = 0;
  for (let k = -radius; k <= radius; k += 1) {
    const weight = Math.exp(-(k * k) / (2 * sigma * sigma));
    kernel.push(weight);
    total += weight;
  }
  let current = points;
  for (let pass = 0; pass < passes; pass += 1) {
    const next = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const out = [0, 0, 0];
      for (let k = -radius; k <= radius; k += 1) {
        const point = current[(i + k + n) % n];
        const weight = kernel[k + radius];
        out[0] += point[0] * weight;
        out[1] += point[1] * weight;
        out[2] += point[2] * weight;
      }
      next[i] = [out[0] / total, out[1] / total, out[2] / total];
    }
    current = next;
  }
  return current;
}

// A moving average around a closed loop of numbers.
function smoothLoop(values, radius) {
  const n = values.length;
  const out = new Array(n);
  let total = 0;
  for (let i = -radius; i <= radius; i += 1) total += values[(i + n) % n];
  for (let i = 0; i < n; i += 1) {
    out[i] = total / (radius * 2 + 1);
    total -= values[(i - radius + n) % n];
    total += values[(i + radius + 1) % n];
  }
  return out;
}

function normalise(v) {
  const length = Math.hypot(v[0], v[1], v[2]) || 1;
  return [v[0] / length, v[1] / length, v[2] / length];
}

function cross(a, b) {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export class Track {
  constructor() {
    this.buildCentreline();
    this.buildFrames();
    this.buildLengths();
    this.buildRacingLine();
    this.startIndex = 0;
    this.buildMeshes();
  }

  // Sample the closed circuit into evenly spaced points.
  buildCentreline() {
    const total = CIRCUIT.samples;
    // Round the corners of the control polygon, then take evenly spaced
    // points along the result. Straights and arcs, so the road never folds
    // back on itself.
    const rounded = filletPolygon(CIRCUIT.controlPoints, 16);
    this.centre = resample(rounded, total);
    // A light blur takes the last of the jitter off the joins.
    this.centre = blur(this.centre, 2, 1);
  }

  // Tangents, right vectors, banking and the curvature that drives it all.
  buildFrames() {
    const n = this.centre.length;
    this.right = [];
    this.up = [];
    this.curvature = [];
    this.buildTangents();

    // Curvature as the rate of change of heading. Positive means the road
    // turns towards the driver's right.
    const rawCurvature = [];
    for (let i = 0; i < n; i += 1) {
      const previous = this.tangent[(i - 1 + n) % n];
      const next = this.tangent[(i + 1) % n];
      const before = Math.atan2(previous[2], previous[0]);
      const after = Math.atan2(next[2], next[0]);
      let turn = after - before;
      if (turn > Math.PI) turn -= Math.PI * 2;
      if (turn < -Math.PI) turn += Math.PI * 2;
      const segment = Math.hypot(
        this.centre[(i + 1) % n][0] - this.centre[i][0],
        this.centre[(i + 1) % n][2] - this.centre[i][2],
      );
      // The turn above spans two samples, so the rate of change of heading
      // is the turn over twice the distance between them.
      rawCurvature.push(segment > 1e-6 ? turn / (2 * segment) : 0);
    }
    // Two samples either side are enough to shake out the jitter a discrete
    // heading leaves behind, and the drivers plan their corners off this.
    this.curvature = rawCurvature.map((_, i) => {
      let total = 0;
      for (let k = -4; k <= 4; k += 1) total += rawCurvature[(i + k + n) % n];
      return total / 9;
    });
    // The banked frame: the outside of a corner is raised. The bank is kept
    // because the frames are built again once the road has been lifted.
    this.bank = [];
    for (let i = 0; i < n; i += 1) {
      // The outside of a corner is raised, but only a corner: on the straights
      // the road stays flat.
      this.bank.push(clamp(this.curvature[i] * 3.6, -0.1, 0.1));
    }
    this.buildFrameVectors();

    // The tarmac has to stay above the desert floor. A banked corner tips
    // the outer edge of the road down, and where that edge falls under the
    // sand the sand draws over the asphalt and the road breaks up halfway
    // across the picture. Lift the whole cross-section until its lowest
    // edge clears the sand, and smooth the lift so the road does not step
    // from one corner to the next.
    const deficit = new Array(n);
    for (let i = 0; i < n; i += 1) {
      const lowest = this.centre[i][1] - Math.abs(this.right[i][1]) * CIRCUIT.halfWidth;
      deficit[i] = Math.max(0, SAND_LEVEL + CLEARANCE - lowest);
    }
    const lift = smoothLoop(deficit, 8);
    for (let i = 0; i < n; i += 1) {
      this.centre[i][1] += Math.max(lift[i], deficit[i]);
    }
    // The lift changed the slope of the road, so the tangents and the frames
    // are built again from the new centre line.
    this.buildTangents();
    this.buildFrameVectors();
  }

  // The tangents along the centre line.
  buildTangents() {
    const n = this.centre.length;
    this.tangent = [];
    for (let i = 0; i < n; i += 1) {
      const previous = this.centre[(i - 1 + n) % n];
      const next = this.centre[(i + 1) % n];
      this.tangent.push(normalise([
        next[0] - previous[0],
        next[1] - previous[1],
        next[2] - previous[2],
      ]));
    }
  }

  // The banked frame at every sample: right across the road, up from it.
  buildFrameVectors() {
    const n = this.centre.length;
    this.right = [];
    this.up = [];
    for (let i = 0; i < n; i += 1) {
      const tangent = this.tangent[i];
      const right = normalise(cross(tangent, [0, 1, 0]));
      const up = normalise(cross(right, tangent));
      const bank = this.bank[i];
      const cos = Math.cos(bank);
      const sin = Math.sin(bank);
      this.right.push([
        right[0] * cos - up[0] * sin,
        right[1] * cos - up[1] * sin,
        right[2] * cos - up[2] * sin,
      ]);
      this.up.push([
        up[0] * cos + right[0] * sin,
        up[1] * cos + right[1] * sin,
        up[2] * cos + right[2] * sin,
      ]);
    }
  }

  // Arc length along the loop, so distance and lap progress mean something.
  buildLengths() {
    const n = this.centre.length;
    this.accumulated = [0];
    for (let i = 1; i < n; i += 1) {
      const a = this.centre[i];
      const b = this.centre[i - 1];
      this.accumulated.push(this.accumulated[i - 1] + Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
    const last = this.centre[n - 1];
    const first = this.centre[0];
    this.length = this.accumulated[n - 1] + Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]);
  }

  // How far along the lap a sample is, measured from the start line.
  arcLengthAt(index) {
    const i = ((index % this.centre.length) + this.centre.length) % this.centre.length;
    return this.accumulated[i];
  }

  // A line that runs through the corners instead of around them, used by the
  // opponents to know where to aim.
  buildRacingLine() {
    const n = this.centre.length;
    const raw = new Array(n);
    for (let i = 0; i < n; i += 1) {
      raw[i] = clamp(this.curvature[i] * 120, -1, 1) * 2.3;
    }
    // Smooth it so the line does not zigzag.
    this.racingOffset = new Array(n);
    for (let i = 0; i < n; i += 1) {
      let total = 0;
      for (let k = -6; k <= 6; k += 1) {
        total += raw[(i + k + n) % n];
      }
      this.racingOffset[i] = total / 13;
    }
  }

  // The nearest place on the ribbon to a point in the world, used to tell a
  // car whether it is on the tarmac and how far along the lap it is.
  locate(x, z, hint = -1) {
    const n = this.centre.length;
    let bestIndex = 0;
    let bestDistance = Infinity;
    if (hint >= 0) {
      for (let k = -24; k <= 24; k += 1) {
        const index = (hint + k + n) % n;
        const point = this.centre[index];
        const dx = point[0] - x;
        const dz = point[2] - z;
        const distance = dx * dx + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = index;
        }
      }
      if (bestDistance > 900) bestDistance = Infinity;
    }
    if (!Number.isFinite(bestDistance)) {
      for (let i = 0; i < n; i += 1) {
        const point = this.centre[i];
        const dx = point[0] - x;
        const dz = point[2] - z;
        const distance = dx * dx + dz * dz;
        if (distance < bestDistance) {
          bestDistance = distance;
          bestIndex = i;
        }
      }
    }
    const point = this.centre[bestIndex];
    const right = this.right[bestIndex];
    const dx = x - point[0];
    const dz = z - point[2];
    const lateral = dx * right[0] + dz * right[2];
    return {
      index: bestIndex,
      lateral,
      distance: Math.sqrt(bestDistance),
      height: point[1] + lateral * right[1],
    };
  }

  // The point on the ribbon at a lateral offset from a sample.
  pointAt(index, lateral) {
    const i = ((index % this.centre.length) + this.centre.length) % this.centre.length;
    const centre = this.centre[i];
    const right = this.right[i];
    return [
      centre[0] + right[0] * lateral,
      centre[1] + right[1] * lateral,
      centre[2] + right[2] * lateral,
    ];
  }

  // Height of the road surface at a lateral offset, used to sit cars on it.
  heightAt(index, lateral) {
    const i = ((index % this.centre.length) + this.centre.length) % this.centre.length;
    return this.centre[i][1] + this.right[i][1] * lateral;
  }

  // How wide the verge beside the road can be before it folds over the
  // tarmac on the inside of a corner.
  vergeWidth(index, side) {
    const curvature = this.curvature[index];
    const radius = Math.abs(curvature) > 1e-5 ? 1 / Math.abs(curvature) : Infinity;
    const half = CIRCUIT.halfWidth;
    // A corner turns towards the driver's right when the curvature is
    // positive, so the inside of the corner is the right hand side.
    const inside = side * curvature > 0;
    const limit = inside ? radius - half : radius + half;
    return clamp(limit * 0.8, 2.5, 16);
  }

  // The height of the ground beside the road: the tarmac at its edge, the
  // verge in between and the desert floor beyond it.
  groundHeightAt(index, lateral) {
    const half = CIRCUIT.halfWidth;
    const side = lateral < 0 ? -1 : 1;
    const distance = Math.abs(lateral) - half;
    if (distance <= 0) return this.heightAt(index, lateral);
    const edge = this.heightAt(index, side * half);
    const t = clamp(distance / this.vergeWidth(index, side), 0, 1);
    return lerp(edge, SAND_LEVEL, t);
  }

  // The sample a car should aim at, used by the opponents and the minimap.
  sampleAhead(index, distance) {
    const step = Math.max(1, Math.round((distance / this.length) * this.centre.length));
    return (index + step) % this.centre.length;
  }

  // The direction of travel at a sample, as a heading angle.
  headingAt(index) {
    const i = ((index % this.centre.length) + this.centre.length) % this.centre.length;
    const tangent = this.tangent[i];
    return Math.atan2(tangent[2], tangent[0]);
  }

  buildMeshes() {
    const road = new MeshBuilder();
    const markings = new MeshBuilder();
    const kerbs = new MeshBuilder();
    const props = new MeshBuilder();
    const terrain = new MeshBuilder();
    const n = this.centre.length;
    const half = CIRCUIT.halfWidth;

    // The road surface, one quad per segment, with the banking carried in
    // the corner normals so the surface curves instead of faceting.
    for (let i = 0; i < n; i += 1) {
      const next = (i + 1) % n;
      const c0 = this.centre[i];
      const c1 = this.centre[next];
      const r0 = this.right[i];
      const r1 = this.right[next];
      const u0 = this.up[i];
      const u1 = this.up[next];
      const shade = 0.94 + 0.12 * Math.sin(i * 0.37);
      const colour = [
        PALETTE.asphalt[0] * shade,
        PALETTE.asphalt[1] * shade,
        PALETTE.asphalt[2] * shade,
        1,
      ];
      const left0 = [c0[0] - r0[0] * half, c0[1] - r0[1] * half, c0[2] - r0[2] * half];
      const right0 = [c0[0] + r0[0] * half, c0[1] + r0[1] * half, c0[2] + r0[2] * half];
      const right1 = [c1[0] + r1[0] * half, c1[1] + r1[1] * half, c1[2] + r1[2] * half];
      const left1 = [c1[0] - r1[0] * half, c1[1] - r1[1] * half, c1[2] - r1[2] * half];
      road.quadSmooth(left0, right0, right1, left1, u0, u0, u1, u1, colour);
    }

    // The verge: a band of sand that slopes from the edge of the tarmac down
    // to the desert floor. The tarmac rides above the sand, so the band can
    // slope instead of standing up as a wall, and the ground meets the road
    // the way it does on a real circuit.
    for (let i = 0; i < n; i += 1) {
      const next = (i + 1) % n;
      for (const side of [-1, 1]) {
        const width = this.vergeWidth(i, side);
        const edge0 = this.pointAt(i, side * half);
        const edge1 = this.pointAt(next, side * half);
        const outer0 = this.pointAt(i, side * (half + width));
        const outer1 = this.pointAt(next, side * (half + width));
        outer0[1] = SAND_LEVEL + 0.04;
        outer1[1] = SAND_LEVEL + 0.04;
        const colour = [PALETTE.sandDark[0], PALETTE.sandDark[1], PALETTE.sandDark[2], 1];
        if (side > 0) terrain.quad(edge0, outer0, outer1, edge1, colour);
        else terrain.quad(edge0, edge1, outer1, outer0, colour);
      }
    }

    // White lines along both edges of the tarmac.
    const lineOffset = half - 0.42;
    for (let i = 0; i < n; i += 1) {
      const next = (i + 1) % n;
      for (const side of [-1, 1]) {
        const a = this.pointAt(i, side * lineOffset);
        const b = this.pointAt(next, side * lineOffset);
        const c = this.pointAt(next, side * (lineOffset + 0.17));
        const d = this.pointAt(i, side * (lineOffset + 0.17));
        for (const p of [a, b, c, d]) p[1] += 0.015;
        markings.quadFacing(a, b, c, d, this.up[i], [PALETTE.paint[0], PALETTE.paint[1], PALETTE.paint[2], 1]);
      }
    }

    // Kerbs on the inside of every corner tight enough to deserve one.
    let blockIndex = 0;
    for (let i = 0; i < n; i += 1) {
      const curvature = this.curvature[i];
      if (Math.abs(curvature) < 0.0042) continue;
      const next = (i + 1) % n;
      const side = curvature > 0 ? 1 : -1;
      const inner = half - 0.12;
      const outer = half + CIRCUIT.kerbWidth;
      const a = this.pointAt(i, side * inner);
      const b = this.pointAt(next, side * inner);
      const c = this.pointAt(next, side * outer);
      const d = this.pointAt(i, side * outer);
      // The outer edge of the kerb sits on the verge, not in the air.
      c[1] = this.groundHeightAt(next, side * outer) + 0.03;
      d[1] = this.groundHeightAt(i, side * outer) + 0.03;
      const red = Math.floor(blockIndex / 3) % 2 === 0;
      const colour = red ? PALETTE.kerbRed : PALETTE.kerbWhite;
      for (const p of [a, b]) p[1] += 0.02;
      kerbs.quadFacing(a, b, c, d, this.up[i], [colour[0], colour[1], colour[2], 1]);
      blockIndex += 1;
    }

    // The start and finish line: two rows of chequer across the road.
    const start = this.startIndex;
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 14; column += 1) {
        const left = -half + (column * 2 * half) / 14;
        const right = left + (2 * half) / 14;
        // One sample per row: a sample is about two metres of road, so the
        // two rows make a chequer about four metres deep.
        const offset = row;
        const a = this.pointAt(start + offset, left);
        const b = this.pointAt(start + offset + 1, left);
        const c = this.pointAt(start + offset + 1, right);
        const d = this.pointAt(start + offset, right);
        for (const p of [a, b, c, d]) p[1] += 0.018;
        const white = (row + column) % 2 === 0;
        const colour = white ? [0.94, 0.94, 0.92, 1] : [0.06, 0.06, 0.07, 1];
        markings.quadFacing(a, b, c, d, this.up[start + offset], colour);
      }
    }

    this.buildGantry(props);
    this.buildBarriers(props);
    this.buildScenery(terrain, props);

    this.meshes = { road, markings, kerbs, props, terrain };
  }

  // The bridge over the start line: two towers, a beam and one board, all
  // built in the frame of the road, so the frame reads as a single object
  // with the right perspective on both sides.
  buildGantry(props) {
    const index = this.startIndex;
    const centre = this.centre[index];
    const tangent = this.tangent[index];
    const right = this.right[index];
    const up = this.up[index];
    const half = CIRCUIT.halfWidth;
    const towerOffset = half + 2.6;
    const height = 7.4;
    const beamBottom = height - 0.4;
    const beamTop = height + 2.2;
    const gantry = new MeshBuilder();
    const steel = [PALETTE.gantry[0], PALETTE.gantry[1], PALETTE.gantry[2], 1];
    const trim = [PALETTE.gantryTrim[0], PALETTE.gantryTrim[1], PALETTE.gantryTrim[2], 1];
    for (const side of [-1, 1]) {
      const x = side * towerOffset;
      // The foot of the tower stands on the ground beside the road.
      const ground = this.groundHeightAt(index, side * towerOffset) - centre[1];
      gantry.box([x - 1.15, ground - 0.5, -1.15], [x + 1.15, ground + 0.4, 1.15], trim);
      gantry.box([x - 0.5, ground + 0.3, -0.5], [x + 0.5, beamBottom + 0.25, 0.5], steel);
      // A brace between the tower and the beam.
      gantry.box([x - 0.3, beamBottom - 1.5, -0.3], [x + 0.3, beamBottom + 0.15, 0.3], steel);
    }
    // The beam across the road, with a trim strip along its lower edge.
    gantry.box([-towerOffset - 1.1, beamBottom, -0.5], [towerOffset + 1.1, beamTop, 0.5], steel);
    gantry.box([-towerOffset - 1.15, beamBottom, -0.56], [towerOffset + 1.15, beamBottom + 0.34, -0.5], trim);
    // One board, carrying the name of the circuit and the line it is. It is
    // turned end for end, so it faces the cars as they arrive, and it is
    // hung on the top of the beam so the countdown does not cover it.
    //
    // The road frame is left handed, so the turn has to be matched in x as
    // well: with the flip in x alone the letters are wound the wrong way
    // round and the whole board is culled, and with no flip at all the words
    // come out mirrored.
    const sign = buildSignPanel(
      ['VULTURE MESA', 'START / FINISH'],
      1.15,
      [0.97, 0.95, 0.9, 1],
      [0.11, 0.12, 0.15, 1],
      0.45,
    );
    gantry.append(sign, [
      1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, -1, 0,
      0, 9.564, -0.575, 1,
    ]);
    // The five start lights, in a housing that hangs off the beam.
    this.lampPositions = [];
    for (let i = 0; i < 5; i += 1) {
      const x = (i - 2) * 1.55;
      gantry.box([x - 0.45, beamBottom - 0.8, -0.32], [x + 0.45, beamBottom, 0.32], [0.09, 0.09, 0.1, 1]);
      gantry.box([x - 0.3, beamBottom - 0.72, -0.36], [x + 0.3, beamBottom - 0.52, -0.32], [0.16, 0.14, 0.12, 1]);
      this.lampPositions.push([
        centre[0] + right[0] * x + tangent[0] * 0.36,
        centre[1] + beamBottom - 0.62,
        centre[2] + right[2] * x + tangent[2] * 0.36,
      ]);
    }
    props.append(gantry, [
      right[0], right[1], right[2], 0,
      up[0], up[1], up[2], 0,
      tangent[0], tangent[1], tangent[2], 0,
      centre[0], centre[1], centre[2], 1,
    ]);
  }

  // Concrete walls and tyre stacks on the outside of the quick corners. The
  // wall is one continuous run with posts under it, so it does not break up
  // into floating pieces.
  buildBarriers(props) {
    const n = this.centre.length;
    const half = CIRCUIT.halfWidth;
    const offset = half + 3.6;
    // Every corner tight enough to need a wall, with the short gaps between
    // two corners filled in, so the run never has a hole in it.
    const wall = new Array(n).fill(false);
    for (let i = 0; i < n; i += 1) {
      if (Math.abs(this.curvature[i]) < 0.0055) continue;
      wall[i] = true;
      for (let k = 1; k <= 4; k += 1) {
        const ahead = (i + k) % n;
        const behind = (i - k + n) % n;
        if (Math.abs(this.curvature[ahead]) >= 0.0035) wall[ahead] = true;
        if (Math.abs(this.curvature[behind]) >= 0.0035) wall[behind] = true;
      }
    }
    for (let i = 0; i < n; i += 1) {
      if (!wall[i]) continue;
      const curvature = this.curvature[i];
      const side = curvature > 0 ? -1 : 1;
      const next = (i + 1) % n;
      const a = this.pointAt(i, side * offset);
      const b = this.pointAt(next, side * offset);
      const groundA = this.groundHeightAt(i, side * offset);
      const groundB = this.groundHeightAt(next, side * offset);
      const right = this.right[i];
      // The wall faces back towards the track, so it is seen from the road.
      const facing = [-right[0] * side, -right[1] * side, -right[2] * side];
      props.quadFacing(
        [a[0], groundA - 0.05, a[2]],
        [b[0], groundB - 0.05, b[2]],
        [b[0], groundB + 1.1, b[2]],
        [a[0], groundA + 1.1, a[2]],
        facing,
        [PALETTE.concrete[0], PALETTE.concrete[1], PALETTE.concrete[2], 1],
      );
      // A post every few samples, standing on the ground.
      if (i % 5 === 0) {
        props.box(
          [a[0] - 0.17, groundA - 0.2, a[2] - 0.17],
          [a[0] + 0.17, groundA + 1.15, a[2] + 0.17],
          [PALETTE.concrete[0] * 0.78, PALETTE.concrete[1] * 0.78, PALETTE.concrete[2] * 0.78, 1],
        );
      }
      // A stack of tyres standing on the gantry tower would sit inside the
      // tower foot, so the start line is kept clear of them.
      const fromStart = Math.min(
        (i - this.startIndex + n) % n,
        (this.startIndex - i + n) % n,
      );
      if (i % 9 === 0 && fromStart > 2) {
        const stack = this.pointAt(i, side * (half + 2.6));
        const ground = this.groundHeightAt(i, side * (half + 2.6));
        for (let layer = 0; layer < 2; layer += 1) {
          props.cylinderX(
            [stack[0], ground + 0.36 + layer * 0.44, stack[2]],
            0.64,
            0.3,
            10,
            [PALETTE.tyre[0], PALETTE.tyre[1], PALETTE.tyre[2], 1],
          );
        }
      }
    }
  }

  // Sand, rock and the few structures that make the place feel inhabited.
  buildScenery(terrain, props) {
    const random = makeRandom(20261202);
    const size = 640;
    const grid = 12;
    for (let x = 0; x < grid; x += 1) {
      for (let z = 0; z < grid; z += 1) {
        const x0 = -size + (x * size * 2) / grid;
        const z0 = -size + (z * size * 2) / grid;
        const step = (size * 2) / grid;
        const tone = 0.86 + random() * 0.24;
        terrain.quad(
          [x0, SAND_LEVEL, z0],
          [x0, SAND_LEVEL, z0 + step],
          [x0 + step, SAND_LEVEL, z0 + step],
          [x0 + step, SAND_LEVEL, z0],
          [PALETTE.sand[0] * tone, PALETTE.sand[1] * tone, PALETTE.sand[2] * tone, 1],
        );
      }
    }

    // The skyline: blocks of rock with a lit band of windows and a darker
    // base, so they read as a settlement rather than as blank slabs. Nothing
    // is put behind the gantry, where it would cut across the board.
    const startCentre = this.centre[this.startIndex];
    const startTangent = this.tangent[this.startIndex];
    for (let i = 0; i < 26; i += 1) {
      const angle = random() * Math.PI * 2;
      const distance = 260 + random() * 330;
      const x = Math.cos(angle) * distance;
      const z = Math.sin(angle) * distance;
      const dx = x - startCentre[0];
      const dz = z - startCentre[2];
      const along = dx * startTangent[0] + dz * startTangent[2];
      const across = Math.abs(dx * -startTangent[2] + dz * startTangent[0]);
      if (along > 120 && across < 90) continue;
      const height = 16 + random() * 46;
      const width = 24 + random() * 42;
      const tone = 0.8 + random() * 0.35;
      props.box(
        [x - width / 2, -1, z - width / 2],
        [x + width / 2, height, z + width / 2],
        [PALETTE.rock[0] * tone, PALETTE.rock[1] * tone, PALETTE.rock[2] * tone, 1],
      );
      // A darker base strip, so the block has a foot.
      props.box(
        [x - width / 2 - 1.2, -1, z - width / 2 - 1.2],
        [x + width / 2 + 1.2, height * 0.22, z + width / 2 + 1.2],
        [PALETTE.rock[0] * tone * 0.7, PALETTE.rock[1] * tone * 0.7, PALETTE.rock[2] * tone * 0.7, 1],
      );
      // A band of lit windows across the middle of the block.
      const bandY = height * 0.58;
      props.box(
        [x - width / 2 - 0.5, bandY, z - width / 2 - 0.5],
        [x + width / 2 + 0.5, bandY + height * 0.14, z + width / 2 + 0.5],
        [PALETTE.window[0] * 0.92, PALETTE.window[1] * 0.92, PALETTE.window[2] * 0.92, 1],
      );
      props.box(
        [x - width / 2 + 4, height, z - width / 2 + 4],
        [x + width / 2 - 3, height + 8 + random() * 15, z + width / 2 - 3],
        [PALETTE.rockLight[0] * tone, PALETTE.rockLight[1] * tone, PALETTE.rockLight[2] * tone, 1],
      );
      // The shadow it throws across the sand, away from the sun.
      const length = height * 1.2;
      const sx = x + 0.46 * length;
      const sz = z + 0.72 * length;
      const half = width / 2;
      terrain.quad(
        [x - half, SAND_LEVEL + 0.02, z - half],
        [x - half, SAND_LEVEL + 0.02, z - half + length],
        [x + half, SAND_LEVEL + 0.02, z - half + length],
        [x + half, SAND_LEVEL + 0.02, z - half],
        [PALETTE.sandShadow[0], PALETTE.sandShadow[1], PALETTE.sandShadow[2], 1],
      );
      void sx;
      void sz;
    }

    // The scrub along the track: bushes with a stem and rocks, sunk into the
    // sand and each with a shadow, so they sit on the ground.
    for (let i = 0; i < 90; i += 1) {
      const index = Math.floor(random() * this.centre.length);
      const side = random() > 0.5 ? 1 : -1;
      const lateral = side * (CIRCUIT.halfWidth + 8 + random() * 70);
      const point = this.pointAt(index, lateral);
      const ground = this.groundHeightAt(index, lateral);
      const sizeRock = 0.5 + random() * 1.9;
      const tone = 0.85 + random() * 0.3;
      if (random() < 0.55) {
        // A bush: a stem with a crown of leaves on it.
        const height = 0.7 + random() * 0.9;
        props.box(
          [point[0] - 0.09, ground - 0.12, point[2] - 0.09],
          [point[0] + 0.09, ground + height * 0.6, point[2] + 0.09],
          [PALETTE.stem[0], PALETTE.stem[1], PALETTE.stem[2], 1],
        );
        props.box(
          [point[0] - sizeRock * 0.6, ground + height * 0.42, point[2] - sizeRock * 0.6],
          [point[0] + sizeRock * 0.6, ground + height, point[2] + sizeRock * 0.6],
          [PALETTE.shrub[0] * tone, PALETTE.shrub[1] * tone, PALETTE.shrub[2] * tone, 1],
        );
        props.box(
          [point[0] - sizeRock * 0.34, ground + height * 0.2, point[2] - sizeRock * 0.38],
          [point[0] + sizeRock * 0.34, ground + height * 0.68, point[2] + sizeRock * 0.38],
          [PALETTE.shrubDark[0] * tone, PALETTE.shrubDark[1] * tone, PALETTE.shrubDark[2] * tone, 1],
        );
      } else {
        // A rock, sunk into the sand.
        props.box(
          [point[0] - sizeRock, ground - 0.25, point[2] - sizeRock],
          [point[0] + sizeRock, ground + sizeRock * 0.7, point[2] + sizeRock],
          [PALETTE.rock[0] * tone, PALETTE.rockLight[1] * tone, PALETTE.rock[2] * tone, 1],
        );
      }
      // The shadow it sits in.
      terrain.quad(
        [point[0] - sizeRock, ground + 0.02, point[2] - sizeRock],
        [point[0] - sizeRock, ground + 0.02, point[2] + sizeRock],
        [point[0] + sizeRock, ground + 0.02, point[2] + sizeRock],
        [point[0] + sizeRock, ground + 0.02, point[2] - sizeRock],
        [PALETTE.sandShadow[0], PALETTE.sandShadow[1], PALETTE.sandShadow[2], 1],
      );
    }

    // The grandstand along the start straight: stepped rows of seats that
    // stand on the ground, with posts under the front row.
    const standStart = this.startIndex + 3;
    const standRows = 5;
    const seatWidth = 1.5;
    for (let row = 0; row < standRows; row += 1) {
      const lateral = -(CIRCUIT.halfWidth + 9 + row * seatWidth);
      const top = this.groundHeightAt(standStart, lateral) + 0.55 + row * 0.72;
      for (let step = 0; step < 26; step += 1) {
        const index = (standStart + step) % this.centre.length;
        const next = (index + 1) % this.centre.length;
        const a = this.pointAt(index, lateral);
        const b = this.pointAt(next, lateral);
        const c = this.pointAt(next, lateral - seatWidth);
        const d = this.pointAt(index, lateral - seatWidth);
        const tone = 0.7 + ((row * 7 + step * 13) % 11) / 22;
        // The step the people sit on.
        for (const p of [a, b, c, d]) p[1] = top;
        props.quadFacing(a, b, c, d, [0, 1, 0], [tone * 0.85, tone * 0.72, tone * 0.62, 1]);
        // The riser down to the row in front of it, and on down to the sand,
        // so no step of the terrace is left hanging in the air.
        const groundFront = this.groundHeightAt(index, lateral) - 0.25;
        const front = Math.min(top - 0.72, groundFront);
        const facing = [-this.right[index][0], -this.right[index][1], -this.right[index][2]];
        props.quadFacing(
          [a[0], top, a[2]],
          [b[0], top, b[2]],
          [b[0], front, b[2]],
          [a[0], front, a[2]],
          facing,
          [tone * 0.58, tone * 0.48, tone * 0.4, 1],
        );
      }
      // Posts under the back of the terrace, down to the ground.
      for (let step = 0; step < 26; step += 4) {
        const index = (standStart + step) % this.centre.length;
        const post = this.pointAt(index, lateral - seatWidth + 0.25);
        const ground = this.groundHeightAt(index, lateral - seatWidth + 0.25);
        props.box(
          [post[0] - 0.16, ground - 0.25, post[2] - 0.16],
          [post[0] + 0.16, top, post[2] + 0.16],
          [0.34, 0.28, 0.24, 1],
        );
      }
    }
  }
}
