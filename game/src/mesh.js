// A tiny mesh builder. Everything in the game is built from triangles pushed
// into one of these, then uploaded to the GPU as a single buffer.
//
// Winding rule: a quad is given as four corners in counter-clockwise order
// as seen from the face you want to see. The builder works out the normal
// from those corners, and quadFacing takes the normal you want and fixes the
// winding to match it, so a surface can never end up invisible.

export class MeshBuilder {
  constructor() {
    this.positions = [];
    this.normals = [];
    this.colors = [];
    this.indices = [];
  }

  get triangleCount() {
    return this.indices.length / 3;
  }

  // Add one vertex and return its index.
  vertex(x, y, z, nx, ny, nz, color) {
    const index = this.positions.length / 3;
    this.positions.push(x, y, z);
    this.normals.push(nx, ny, nz);
    this.colors.push(color[0], color[1], color[2], color[3] ?? 1);
    return index;
  }

  triangle(a, b, c) {
    this.indices.push(a, b, c);
  }

  // A flat quad from four corners, wound counter-clockwise when seen from
  // the front. The normal comes from the corners themselves.
  quad(p0, p1, p2, p3, color) {
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p3[0] - p0[0];
    const vy = p3[1] - p0[1];
    const vz = p3[2] - p0[2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const length = Math.hypot(nx, ny, nz) || 1;
    nx /= length;
    ny /= length;
    nz /= length;
    const a = this.vertex(p0[0], p0[1], p0[2], nx, ny, nz, color);
    const b = this.vertex(p1[0], p1[1], p1[2], nx, ny, nz, color);
    const c = this.vertex(p2[0], p2[1], p2[2], nx, ny, nz, color);
    const d = this.vertex(p3[0], p3[1], p3[2], nx, ny, nz, color);
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  // A quad with a normal you set yourself, which keeps flat surfaces flat.
  quadWithNormal(p0, p1, p2, p3, normal, color) {
    const a = this.vertex(p0[0], p0[1], p0[2], normal[0], normal[1], normal[2], color);
    const b = this.vertex(p1[0], p1[1], p1[2], normal[0], normal[1], normal[2], color);
    const c = this.vertex(p2[0], p2[1], p2[2], normal[0], normal[1], normal[2], color);
    const d = this.vertex(p3[0], p3[1], p3[2], normal[0], normal[1], normal[2], color);
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  // A quad with a normal per corner, for a surface that bends.
  quadSmooth(p0, p1, p2, p3, n0, n1, n2, n3, color) {
    const a = this.vertex(p0[0], p0[1], p0[2], n0[0], n0[1], n0[2], color);
    const b = this.vertex(p1[0], p1[1], p1[2], n1[0], n1[1], n1[2], color);
    const c = this.vertex(p2[0], p2[1], p2[2], n2[0], n2[1], n2[2], color);
    const d = this.vertex(p3[0], p3[1], p3[2], n3[0], n3[1], n3[2], color);
    this.triangle(a, b, c);
    this.triangle(a, c, d);
  }

  // A quad that must face a given direction. The winding is corrected so the
  // face is always visible from the side the normal points at.
  quadFacing(p0, p1, p2, p3, normal, color) {
    const ux = p1[0] - p0[0];
    const uy = p1[1] - p0[1];
    const uz = p1[2] - p0[2];
    const vx = p3[0] - p0[0];
    const vy = p3[1] - p0[1];
    const vz = p3[2] - p0[2];
    const nx = uy * vz - uz * vy;
    const ny = uz * vx - ux * vz;
    const nz = ux * vy - uy * vx;
    if (nx * normal[0] + ny * normal[1] + nz * normal[2] >= 0) {
      this.quadWithNormal(p0, p1, p2, p3, normal, color);
    } else {
      this.quadWithNormal(p0, p3, p2, p1, normal, color);
    }
  }

  // An axis-aligned box, given its two opposite corners.
  box(min, max, color, faceColors = null) {
    const [x0, y0, z0] = min;
    const [x1, y1, z1] = max;
    const shade = (index, fallback) => (faceColors && faceColors[index]) || fallback;
    // top, bottom, and the four sides
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], shade(0, color));
    this.quad([x0, y0, z1], [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], shade(1, color));
    this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], shade(2, color));
    this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], shade(3, color));
    this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], shade(4, color));
    this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], shade(5, color));
  }

  // A flat horizontal rectangle, handy for road pieces and panels.
  plane(x0, z0, x1, z1, y, color, up = true) {
    if (up) this.quad([x0, y, z0], [x0, y, z1], [x1, y, z1], [x1, y, z0], color);
    else this.quad([x0, y, z1], [x0, y, z0], [x1, y, z0], [x1, y, z1], color);
  }

  // A cylinder standing on the x axis, used for wheels. The side faces point
  // away from the axis, so a wheel is solid from the outside.
  cylinderX(center, radius, halfLength, segments, color, capColor = null) {
    const [cx, cy, cz] = center;
    const ring = [];
    for (let i = 0; i < segments; i += 1) {
      const angle = (i / segments) * Math.PI * 2;
      ring.push([Math.cos(angle) * radius, Math.sin(angle) * radius]);
    }
    for (let i = 0; i < segments; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % segments];
      const p0 = [cx - halfLength, cy + a[0], cz + a[1]];
      const p1 = [cx + halfLength, cy + a[0], cz + a[1]];
      const p2 = [cx + halfLength, cy + b[0], cz + b[1]];
      const p3 = [cx - halfLength, cy + b[0], cz + b[1]];
      // Wound so the outside of the cylinder is the front face.
      this.quad(p0, p3, p2, p1, color);
    }
    const cap = capColor || color;
    for (let i = 0; i < segments; i += 1) {
      const a = ring[i];
      const b = ring[(i + 1) % segments];
      this.triangle(
        this.vertex(cx + halfLength, cy, cz, 1, 0, 0, cap),
        this.vertex(cx + halfLength, cy + a[0], cz + a[1], 1, 0, 0, cap),
        this.vertex(cx + halfLength, cy + b[0], cz + b[1], 1, 0, 0, cap),
      );
      this.triangle(
        this.vertex(cx - halfLength, cy, cz, -1, 0, 0, cap),
        this.vertex(cx - halfLength, cy + b[0], cz + b[1], -1, 0, 0, cap),
        this.vertex(cx - halfLength, cy + a[0], cz + a[1], -1, 0, 0, cap),
      );
    }
  }

  // Merge another builder's triangles into this one, moved by a matrix.
  append(other, matrix = null) {
    const base = this.positions.length / 3;
    const count = other.positions.length / 3;
    for (let i = 0; i < count; i += 1) {
      let x = other.positions[i * 3];
      let y = other.positions[i * 3 + 1];
      let z = other.positions[i * 3 + 2];
      let nx = other.normals[i * 3];
      let ny = other.normals[i * 3 + 1];
      let nz = other.normals[i * 3 + 2];
      if (matrix) {
        const tx = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12];
        const ty = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13];
        const tz = matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14];
        x = tx;
        y = ty;
        z = tz;
        const rx = matrix[0] * nx + matrix[4] * ny + matrix[8] * nz;
        const ry = matrix[1] * nx + matrix[5] * ny + matrix[9] * nz;
        const rz = matrix[2] * nx + matrix[6] * ny + matrix[10] * nz;
        const length = Math.hypot(rx, ry, rz) || 1;
        nx = rx / length;
        ny = ry / length;
        nz = rz / length;
      }
      this.positions.push(x, y, z);
      this.normals.push(nx, ny, nz);
      this.colors.push(
        other.colors[i * 4],
        other.colors[i * 4 + 1],
        other.colors[i * 4 + 2],
        other.colors[i * 4 + 3],
      );
    }
    for (const index of other.indices) this.indices.push(index + base);
    return this;
  }

  // The interleaved buffer the GPU wants: position, normal, colour.
  toBuffer() {
    const vertexCount = this.positions.length / 3;
    const data = new Float32Array(vertexCount * 10);
    for (let i = 0; i < vertexCount; i += 1) {
      const o = i * 10;
      data[o] = this.positions[i * 3];
      data[o + 1] = this.positions[i * 3 + 1];
      data[o + 2] = this.positions[i * 3 + 2];
      data[o + 3] = this.normals[i * 3];
      data[o + 4] = this.normals[i * 3 + 1];
      data[o + 5] = this.normals[i * 3 + 2];
      data[o + 6] = this.colors[i * 4];
      data[o + 7] = this.colors[i * 4 + 1];
      data[o + 8] = this.colors[i * 4 + 2];
      data[o + 9] = this.colors[i * 4 + 3];
    }
    return { data, indices: new Uint32Array(this.indices), vertexCount };
  }
}
