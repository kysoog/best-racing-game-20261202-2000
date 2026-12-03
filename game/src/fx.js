// Effects that show what the car is doing: rubber laid down on the tarmac
// when a car slides, and smoke coming off the tyres when it really lets go.

import { PALETTE } from './config.js';
import { clamp, makeRandom } from './math.js';
import { MeshBuilder } from './mesh.js';

// Marks left on the road. A ring buffer of quads, uploaded when they change.
export class SkidMarks {
  constructor(gl, capacity = 1400) {
    this.gl = gl;
    this.capacity = capacity;
    this.segments = [];
    this.dirty = true;
    this.mesh = null;
    this.last = new Map();
  }

  // Record a mark under a wheel, if that wheel is slipping. The height comes
  // with it, because the road goes up and down and the rubber has to stay on
  // the tarmac.
  record(key, x, y, z, heading, width, strength) {
    if (strength < 0.12) return;
    const previous = this.last.get(key);
    this.last.set(key, { x, y, z });
    if (!previous) return;
    const dx = x - previous.x;
    const dz = z - previous.z;
    const length = Math.hypot(dx, dz);
    if (length < 0.35 || length > 6) return;
    const nx = -Math.sin(heading);
    const nz = Math.cos(heading);
    const halfWidth = width * 0.5;
    const alpha = clamp(strength * 0.85, 0.1, 0.62);
    this.segments.push({
      x0: previous.x, y0: previous.y, z0: previous.z,
      x1: x, y1: y, z1: z, nx, nz, halfWidth, alpha,
    });
    if (this.segments.length > this.capacity) this.segments.shift();
    this.dirty = true;
  }

  // Build the geometry for the marks and put it on the GPU.
  sync() {
    if (!this.dirty) return;
    const builder = new MeshBuilder();
    for (const segment of this.segments) {
      const colour = [0.05, 0.05, 0.06, segment.alpha];
      const a = [segment.x0 + segment.nx * segment.halfWidth, segment.y0 + 0.02, segment.z0 + segment.nz * segment.halfWidth];
      const b = [segment.x0 - segment.nx * segment.halfWidth, segment.y0 + 0.02, segment.z0 - segment.nz * segment.halfWidth];
      const c = [segment.x1 - segment.nx * segment.halfWidth, segment.y1 + 0.02, segment.z1 - segment.nz * segment.halfWidth];
      const d = [segment.x1 + segment.nx * segment.halfWidth, segment.y1 + 0.02, segment.z1 + segment.nz * segment.halfWidth];
      builder.quad(a, b, c, d, colour);
    }
    if (!this.mesh) {
      this.mesh = this.gl.uploadMesh(builder, true);
    } else {
      this.gl.updateMesh(this.mesh, builder);
    }
    this.dirty = false;
  }

  clear() {
    this.segments.length = 0;
    this.last.clear();
    this.dirty = true;
  }
}

// A soft shadow under every car, so the body sits on the road instead of
// hovering over it. The quad is laid in the plane of the road the car is on,
// so it follows the banking.
export class ContactShadows {
  constructor(gl) {
    this.gl = gl;
    this.mesh = null;
  }

  sync(cars) {
    const builder = new MeshBuilder();
    for (const car of cars) {
      const colour = [0.03, 0.03, 0.04, 0.45];
      const corner = (along, across, up) => [
        car.x + car.forward[0] * along + car.left[0] * across + car.up[0] * up,
        car.y + car.forward[1] * along + car.left[1] * across + car.up[1] * up,
        car.z + car.forward[2] * along + car.left[2] * across + car.up[2] * up,
      ];
      const a = corner(2.1, -1.0, 0.03);
      const b = corner(2.1, 1.0, 0.03);
      const c = corner(-2.3, 1.0, 0.03);
      const d = corner(-2.3, -1.0, 0.03);
      builder.quad(a, b, c, d, colour);
    }
    if (!this.mesh) this.mesh = this.gl.uploadMesh(builder, true);
    else this.gl.updateMesh(this.mesh, builder);
  }
}

// Tyre smoke, drawn as soft billboards facing the camera.
export class Smoke {
  constructor(gl, capacity = 260) {
    this.gl = gl;
    this.capacity = capacity;
    this.particles = [];
    this.random = makeRandom(7717);
    this.buffer = gl.createBuffer();
    this.vao = gl.createVertexArray();
    this.buildVao();
  }

  buildVao() {
    const gl = this.gl;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    const stride = 10 * 4;
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 3, gl.FLOAT, false, stride, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, stride, 12);
    gl.enableVertexAttribArray(2);
    gl.vertexAttribPointer(2, 1, gl.FLOAT, false, stride, 20);
    gl.enableVertexAttribArray(3);
    gl.vertexAttribPointer(3, 1, gl.FLOAT, false, stride, 24);
    gl.enableVertexAttribArray(4);
    gl.vertexAttribPointer(4, 3, gl.FLOAT, false, stride, 28);
    gl.bindVertexArray(null);
  }

  spawn(x, y, z, strength) {
    if (this.particles.length >= this.capacity) this.particles.shift();
    this.particles.push({
      x: x + (this.random() - 0.5) * 0.5,
      y: y + 0.1 + this.random() * 0.2,
      z: z + (this.random() - 0.5) * 0.5,
      size: 0.5 + this.random() * 0.7,
      life: 0.9 + this.random() * 0.7,
      age: 0,
      strength,
      driftX: (this.random() - 0.5) * 1.4,
      driftZ: (this.random() - 0.5) * 1.4,
    });
  }

  update(dt) {
    for (const particle of this.particles) {
      particle.age += dt;
      particle.x += particle.driftX * dt;
      particle.z += particle.driftZ * dt;
      particle.y += 0.55 * dt;
      particle.size += 1.5 * dt;
    }
    this.particles = this.particles.filter((particle) => particle.age < particle.life);
  }

  // The particles as a single dynamic buffer.
  sync() {
    const gl = this.gl;
    const data = new Float32Array(this.particles.length * 4 * 10);
    const indices = new Uint32Array(this.particles.length * 6);
    let vertex = 0;
    let index = 0;
    for (const particle of this.particles) {
      const fade = 1 - particle.age / particle.life;
      const alpha = fade * fade * 0.5 * particle.strength;
      const size = particle.size;
      const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
      for (const [cx, cy] of corners) {
        const o = vertex * 10;
        data[o] = particle.x;
        data[o + 1] = particle.y;
        data[o + 2] = particle.z;
        data[o + 3] = cx;
        data[o + 4] = cy;
        data[o + 5] = size;
        data[o + 6] = alpha;
        data[o + 7] = PALETTE.smoke[0];
        data[o + 8] = PALETTE.smoke[1];
        data[o + 9] = PALETTE.smoke[2];
        vertex += 1;
      }
      indices[index] = vertex - 4;
      indices[index + 1] = vertex - 3;
      indices[index + 2] = vertex - 2;
      indices[index + 3] = vertex - 4;
      indices[index + 4] = vertex - 2;
      indices[index + 5] = vertex - 1;
      index += 6;
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.DYNAMIC_DRAW);
    this.count = index;
  }
}
