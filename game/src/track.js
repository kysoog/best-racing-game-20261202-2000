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
import { buildSign } from './sign.js';

const SAND_LEVEL = -0.08;

// Catmull-Rom through four control points, t in [0,1].
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i += 1) {
    out[i] = 0.5 * (
      2 * p1[i]
      + (-p0[i] + p2[i]) * t
      + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2
      + (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3
    );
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

  // Sample the closed spline into evenly spaced points.
  buildCentreline() {
    const points = CIRCUIT.controlPoints;
    const count = points.length;
    const total = CIRCUIT.samples;
    this.centre = [];
    for (let i = 0; i < total; i += 1) {
      const u = (i / total) * count;
      const segment = Math.floor(u) % count;
      const t = u - Math.floor(u);
      const p0 = points[(segment - 1 + count) % count];
      const p1 = points[segment];
      const p2 = points[(segment + 1) % count];
      const p3 = points[(segment + 2) % count];
      this.centre.push(catmullRom(p0, p1, p2, p3, t));
    }
  }

  // Tangents, right vectors, banking and the curvature that drives it all.
  buildFrames() {
    const n = this.centre.length;
    this.tangent = [];
    this.right = [];
    this.up = [];
    this.curvature = [];
    for (let i = 0; i < n; i += 1) {
      const previous = this.centre[(i - 1 + n) % n];
      const next = this.centre[(i + 1) % n];
      this.tangent.push(normalise([
        next[0] - previous[0],
        next[1] - previous[1],
        next[2] - previous[2],
      ]));
    }
    // Curvature as the rate of change of heading. Positive means the road
    // turns towards the driver's right.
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
      this.curvature.push(segment > 1e-6 ? turn / segment : 0);
    }
    // The banked frame: the outside of a corner is raised.
    for (let i = 0; i < n; i += 1) {
      const tangent = this.tangent[i];
      const right = normalise(cross(tangent, [0, 1, 0]));
      const up = normalise(cross(right, tangent));
      const bank = clamp(this.curvature[i] * 190, -0.14, 0.14);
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
      raw[i] = clamp(this.curvature[i] * 120, -1, 1) * 3.1;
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

    // The shoulder: a skirt from the edge of the tarmac down to the sand, so
    // the ribbon never floats above the ground.
    for (let i = 0; i < n; i += 1) {
      const next = (i + 1) % n;
      for (const side of [-1, 1]) {
        const edge0 = this.pointAt(i, side * half);
        const edge1 = this.pointAt(next, side * half);
        const foot0 = [edge0[0], SAND_LEVEL, edge0[2]];
        const foot1 = [edge1[0], SAND_LEVEL, edge1[2]];
        const colour = [PALETTE.sandDark[0], PALETTE.sandDark[1], PALETTE.sandDark[2], 1];
        if (side > 0) terrain.quad(edge0, edge1, foot1, foot0, colour);
        else terrain.quad(foot0, foot1, edge1, edge0, colour);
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
      const red = Math.floor(blockIndex / 3) % 2 === 0;
      const colour = red ? PALETTE.kerbRed : PALETTE.kerbWhite;
      for (const p of [a, b, c, d]) p[1] += 0.02;
      kerbs.quadFacing(a, b, c, d, this.up[i], [colour[0], colour[1], colour[2], 1]);
      blockIndex += 1;
    }

    // The start and finish line: two rows of chequer across the road.
    const start = this.startIndex;
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 14; column += 1) {
        const left = -half + (column * 2 * half) / 14;
        const right = left + (2 * half) / 14;
        const offset = row * 1.5;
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
    this.buildStartLights(props);

    this.meshes = { road, markings, kerbs, props, terrain };
  }

  // The bridge over the start line, with the circuit's name on it.
  buildGantry(props) {
    const index = this.startIndex;
    const centre = this.centre[index];
    const tangent = this.tangent[index];
    const right = this.right[index];
    const up = this.up[index];
    const half = CIRCUIT.halfWidth;
    const towerOffset = half + 2.6;
    const height = 7.4;
    for (const side of [-1, 1]) {
      const base = [
        centre[0] + right[0] * side * towerOffset,
        centre[1] + right[1] * side * towerOffset,
        centre[2] + right[2] * side * towerOffset,
      ];
      props.box(
        [base[0] - 0.45, base[1], base[2] - 0.45],
        [base[0] + 0.45, base[1] + height, base[2] + 0.45],
        [PALETTE.gantry[0], PALETTE.gantry[1], PALETTE.gantry[2], 1],
      );
      props.box(
        [base[0] - 0.64, base[1] + 0.2, base[2] - 0.64],
        [base[0] + 0.64, base[1] + 0.8, base[2] + 0.64],
        [PALETTE.gantryTrim[0], PALETTE.gantryTrim[1], PALETTE.gantryTrim[2], 1],
      );
    }
    // The beam: local x runs across the road, local y is up, local z is
    // along the direction of travel.
    const beam = new MeshBuilder();
    beam.box(
      [-towerOffset - 0.6, height - 0.3, -0.4],
      [towerOffset + 0.6, height + 1.45, 0.4],
      [PALETTE.gantry[0], PALETTE.gantry[1], PALETTE.gantry[2], 1],
    );
    // The board faces the cars as they arrive, so it is turned end for end.
    const sign = buildSign('VULTURE MESA', 1.2, [0.97, 0.95, 0.9, 1], [0.11, 0.12, 0.15, 1]);
    beam.append(sign, [
      -1, 0, 0, 0,
      0, 1, 0, 0,
      0, 0, -1, 0,
      0, height + 0.3, -0.46, 1,
    ]);
    props.append(beam, [
      right[0], right[1], right[2], 0,
      up[0], up[1], up[2], 0,
      tangent[0], tangent[1], tangent[2], 0,
      centre[0], centre[1], centre[2], 1,
    ]);
  }

  // Concrete blocks and tyre stacks on the outside of the quick corners.
  buildBarriers(props) {
    const n = this.centre.length;
    const half = CIRCUIT.halfWidth;
    for (let i = 0; i < n; i += 1) {
      const curvature = this.curvature[i];
      if (Math.abs(curvature) < 0.0055) continue;
      const side = curvature > 0 ? -1 : 1;
      const next = (i + 1) % n;
      const a = this.pointAt(i, side * (half + 3.6));
      const b = this.pointAt(next, side * (half + 3.6));
      const right = this.right[i];
      // The wall faces back towards the track, so it is seen from the road.
      const facing = [-right[0] * side, -right[1] * side, -right[2] * side];
      props.quadFacing(
        [a[0], a[1] + 0.1, a[2]],
        [b[0], b[1] + 0.1, b[2]],
        [b[0], b[1] + 1.1, b[2]],
        [a[0], a[1] + 1.1, a[2]],
        facing,
        [PALETTE.concrete[0], PALETTE.concrete[1], PALETTE.concrete[2], 1],
      );
      if (i % 9 === 0) {
        const stack = this.pointAt(i, side * (half + 2.6));
        for (let layer = 0; layer < 2; layer += 1) {
          props.cylinderX(
            [stack[0], stack[1] + 0.36 + layer * 0.44, stack[2]],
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
    // Mesas on the skyline: stacked blocks of rock.
    for (let i = 0; i < 26; i += 1) {
      const angle = random() * Math.PI * 2;
      const distance = 260 + random() * 330;
      const x = Math.cos(angle) * distance;
      const z = Math.sin(angle) * distance;
      const height = 16 + random() * 46;
      const width = 24 + random() * 42;
      const tone = 0.8 + random() * 0.35;
      props.box(
        [x - width / 2, -1, z - width / 2],
        [x + width / 2, height, z + width / 2],
        [PALETTE.rock[0] * tone, PALETTE.rock[1] * tone, PALETTE.rock[2] * tone, 1],
      );
      props.box(
        [x - width / 2 + 4, height, z - width / 2 + 4],
        [x + width / 2 - 3, height + 8 + random() * 15, z + width / 2 - 3],
        [PALETTE.rockLight[0] * tone, PALETTE.rockLight[1] * tone, PALETTE.rockLight[2] * tone, 1],
      );
    }
    // Rocks scattered near the track.
    for (let i = 0; i < 90; i += 1) {
      const index = Math.floor(random() * this.centre.length);
      const side = random() > 0.5 ? 1 : -1;
      const lateral = side * (CIRCUIT.halfWidth + 8 + random() * 70);
      const point = this.pointAt(index, lateral);
      const sizeRock = 0.5 + random() * 1.9;
      const tone = 0.85 + random() * 0.3;
      props.box(
        [point[0] - sizeRock, SAND_LEVEL, point[2] - sizeRock],
        [point[0] + sizeRock, SAND_LEVEL + sizeRock * 0.8, point[2] + sizeRock],
        [PALETTE.rock[0] * tone, PALETTE.rockLight[1] * tone, PALETTE.rock[2] * tone, 1],
      );
    }
    // Grandstands along the start straight.
    const start = this.startIndex;
    for (let row = 0; row < 5; row += 1) {
      for (let seat = 0; seat < 26; seat += 1) {
        const index = start + 4 + seat;
        const point = this.pointAt(index, -(CIRCUIT.halfWidth + 13 - row * 1.15));
        const tone = 0.7 + ((row * 7 + seat * 13) % 11) / 22;
        props.box(
          [point[0] - 0.7, point[1] + row * 0.74, point[2] - 0.7],
          [point[0] + 0.7, point[1] + row * 0.74 + 0.68, point[2] + 0.7],
          [tone * 0.85, tone * 0.72, tone * 0.62, 1],
        );
      }
    }
  }

  // Five lamps on the gantry that light up as the countdown runs.
  buildStartLights(props) {
    const index = this.startIndex;
    const centre = this.centre[index];
    const tangent = this.tangent[index];
    const right = this.right[index];
    this.lampPositions = [];
    for (let i = 0; i < 5; i += 1) {
      const offset = (i - 2) * 1.55;
      const position = [
        centre[0] + right[0] * offset + tangent[0] * 0.45,
        centre[1] + 6.55,
        centre[2] + right[2] * offset + tangent[2] * 0.45,
      ];
      this.lampPositions.push(position);
      props.box(
        [position[0] - 0.36, position[1] - 0.36, position[2] - 0.36],
        [position[0] + 0.36, position[1] + 0.36, position[2] + 0.36],
        [0.09, 0.09, 0.1, 1],
      );
    }
  }
}
