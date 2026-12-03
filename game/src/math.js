// Small maths for the renderer and the cars: vectors, 4x4 matrices and the
// few curve helpers the race needs.
//
// One convention is used everywhere in the game. A heading angle theta
// points the car along forward = (cos theta, 0, sin theta) in the xz plane,
// and the car's own right hand side is right = (-sin theta, 0, cos theta).
// Matrices are column-major, the layout WebGL expects.

export const TAU = Math.PI * 2;

export function clamp(value, low, high) {
  return value < low ? low : value > high ? high : value;
}

export function lerp(from, to, t) {
  return from + (to - from) * t;
}

export function smoothstep(edge0, edge1, value) {
  const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

// Frame-rate independent easing towards a target.
export function damp(from, to, rate, dt) {
  return lerp(from, to, 1 - Math.exp(-rate * dt));
}

// The signed turn from one angle to another, in radians, within [-pi, pi].
export function shortestAngle(from, to) {
  let delta = (to - from) % TAU;
  if (delta > Math.PI) delta -= TAU;
  if (delta < -Math.PI) delta += TAU;
  return delta;
}

// A small deterministic random source: the same seed always gives the same
// numbers, which is what makes the screenshot scenes repeatable.
export function makeRandom(seed) {
  let state = (seed >>> 0) || 1;
  return function random() {
    state ^= state << 13;
    state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5;
    state >>>= 0;
    return state / 4294967296;
  };
}

export function vec3(x = 0, y = 0, z = 0) {
  return new Float32Array([x, y, z]);
}

export function v3set(out, x, y, z) {
  out[0] = x;
  out[1] = y;
  out[2] = z;
  return out;
}

export function v3copy(out, a) {
  out[0] = a[0];
  out[1] = a[1];
  out[2] = a[2];
  return out;
}

export function v3add(out, a, b) {
  out[0] = a[0] + b[0];
  out[1] = a[1] + b[1];
  out[2] = a[2] + b[2];
  return out;
}

export function v3sub(out, a, b) {
  out[0] = a[0] - b[0];
  out[1] = a[1] - b[1];
  out[2] = a[2] - b[2];
  return out;
}

export function v3scale(out, a, scale) {
  out[0] = a[0] * scale;
  out[1] = a[1] * scale;
  out[2] = a[2] * scale;
  return out;
}

export function v3dot(a, b) {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function v3cross(out, a, b) {
  const ax = a[0];
  const ay = a[1];
  const az = a[2];
  const bx = b[0];
  const by = b[1];
  const bz = b[2];
  out[0] = ay * bz - az * by;
  out[1] = az * bx - ax * bz;
  out[2] = ax * by - ay * bx;
  return out;
}

export function v3length(a) {
  return Math.hypot(a[0], a[1], a[2]);
}

export function v3normalize(out, a) {
  const length = v3length(a);
  if (length < 1e-8) return v3set(out, 0, 0, 0);
  return v3scale(out, a, 1 / length);
}

export function mat4() {
  const out = new Float32Array(16);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

export function mat4identity(out) {
  out.fill(0);
  out[0] = 1;
  out[5] = 1;
  out[10] = 1;
  out[15] = 1;
  return out;
}

export function mat4copy(out, a) {
  out.set(a);
  return out;
}

export function mat4multiply(out, a, b) {
  const a00 = a[0];
  const a01 = a[1];
  const a02 = a[2];
  const a03 = a[3];
  const a10 = a[4];
  const a11 = a[5];
  const a12 = a[6];
  const a13 = a[7];
  const a20 = a[8];
  const a21 = a[9];
  const a22 = a[10];
  const a23 = a[11];
  const a30 = a[12];
  const a31 = a[13];
  const a32 = a[14];
  const a33 = a[15];
  for (let i = 0; i < 4; i += 1) {
    const b0 = b[i * 4];
    const b1 = b[i * 4 + 1];
    const b2 = b[i * 4 + 2];
    const b3 = b[i * 4 + 3];
    out[i * 4] = b0 * a00 + b1 * a10 + b2 * a20 + b3 * a30;
    out[i * 4 + 1] = b0 * a01 + b1 * a11 + b2 * a21 + b3 * a31;
    out[i * 4 + 2] = b0 * a02 + b1 * a12 + b2 * a22 + b3 * a32;
    out[i * 4 + 3] = b0 * a03 + b1 * a13 + b2 * a23 + b3 * a33;
  }
  return out;
}

export function mat4perspective(out, fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  out.fill(0);
  out[0] = f / aspect;
  out[5] = f;
  out[10] = (far + near) / (near - far);
  out[11] = -1;
  out[14] = (2 * far * near) / (near - far);
  return out;
}

export function mat4ortho(out, left, right, bottom, top, near, far) {
  out.fill(0);
  out[0] = 2 / (right - left);
  out[5] = 2 / (top - bottom);
  out[10] = -2 / (far - near);
  out[12] = -(right + left) / (right - left);
  out[13] = -(top + bottom) / (top - bottom);
  out[14] = -(far + near) / (far - near);
  out[15] = 1;
  return out;
}

export function mat4lookAt(out, eye, center, up) {
  const forward = v3normalize(vec3(), v3sub(vec3(), center, eye));
  // The camera's right hand is forward x up and its up is side x forward, so
  // the view stays right handed: the triangles keep their winding and the
  // camera looks down its own negative z.
  const side = v3normalize(vec3(), v3cross(vec3(), forward, up));
  const trueUp = v3cross(vec3(), side, forward);
  out[0] = side[0];
  out[1] = trueUp[0];
  out[2] = -forward[0];
  out[3] = 0;
  out[4] = side[1];
  out[5] = trueUp[1];
  out[6] = -forward[1];
  out[7] = 0;
  out[8] = side[2];
  out[9] = trueUp[2];
  out[10] = -forward[2];
  out[11] = 0;
  out[12] = -v3dot(side, eye);
  out[13] = -v3dot(trueUp, eye);
  out[14] = v3dot(forward, eye);
  out[15] = 1;
  return out;
}

export function mat4invert(out, a) {
  const a00 = a[0];
  const a01 = a[1];
  const a02 = a[2];
  const a03 = a[3];
  const a10 = a[4];
  const a11 = a[5];
  const a12 = a[6];
  const a13 = a[7];
  const a20 = a[8];
  const a21 = a[9];
  const a22 = a[10];
  const a23 = a[11];
  const a30 = a[12];
  const a31 = a[13];
  const a32 = a[14];
  const a33 = a[15];
  const b00 = a00 * a11 - a01 * a10;
  const b01 = a00 * a12 - a02 * a10;
  const b02 = a00 * a13 - a03 * a10;
  const b03 = a01 * a12 - a02 * a11;
  const b04 = a01 * a13 - a03 * a11;
  const b05 = a02 * a13 - a03 * a12;
  const b06 = a20 * a31 - a21 * a30;
  const b07 = a20 * a32 - a22 * a30;
  const b08 = a20 * a33 - a23 * a30;
  const b09 = a21 * a32 - a22 * a31;
  const b10 = a21 * a33 - a23 * a31;
  const b11 = a22 * a33 - a23 * a32;
  let determinant = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
  if (!determinant) return mat4identity(out);
  determinant = 1 / determinant;
  out[0] = (a11 * b11 - a12 * b10 + a13 * b09) * determinant;
  out[1] = (a02 * b10 - a01 * b11 - a03 * b09) * determinant;
  out[2] = (a31 * b05 - a32 * b04 + a33 * b03) * determinant;
  out[3] = (a22 * b04 - a21 * b05 - a23 * b03) * determinant;
  out[4] = (a12 * b08 - a10 * b11 - a13 * b07) * determinant;
  out[5] = (a00 * b11 - a02 * b08 + a03 * b07) * determinant;
  out[6] = (a32 * b02 - a30 * b05 - a33 * b01) * determinant;
  out[7] = (a20 * b05 - a22 * b02 + a23 * b01) * determinant;
  out[8] = (a10 * b10 - a11 * b08 + a13 * b06) * determinant;
  out[9] = (a01 * b08 - a00 * b10 - a03 * b06) * determinant;
  out[10] = (a30 * b04 - a31 * b02 + a33 * b00) * determinant;
  out[11] = (a21 * b02 - a20 * b04 - a23 * b00) * determinant;
  out[12] = (a11 * b07 - a10 * b09 - a12 * b06) * determinant;
  out[13] = (a00 * b09 - a01 * b07 + a02 * b06) * determinant;
  out[14] = (a31 * b01 - a30 * b03 - a32 * b00) * determinant;
  out[15] = (a20 * b03 - a21 * b01 + a22 * b00) * determinant;
  return out;
}

// A transform built from three world axes instead of angles. The cars use
// this so that banking and pitch come straight from the road surface.
export function mat4Basis(out, left, up, forward, position) {
  out[0] = left[0];
  out[1] = left[1];
  out[2] = left[2];
  out[3] = 0;
  out[4] = up[0];
  out[5] = up[1];
  out[6] = up[2];
  out[7] = 0;
  out[8] = forward[0];
  out[9] = forward[1];
  out[10] = forward[2];
  out[11] = 0;
  out[12] = position[0];
  out[13] = position[1];
  out[14] = position[2];
  out[15] = 1;
  return out;
}

// The transform for a wheel: the car's own axes, the steering of that wheel,
// and the spin of the wheel about its axle.
export function mat4Wheel(out, left, up, forward, steer, spin, position) {
  const cs = Math.cos(steer);
  const ss = Math.sin(steer);
  const cg = Math.cos(spin);
  const sg = Math.sin(spin);
  // The wheel's axle points along the car's left axis, turned by the
  // steering angle. The wheel spins about that axle.
  const axle = [
    left[0] * cs + forward[0] * ss,
    left[1] * cs + forward[1] * ss,
    left[2] * cs + forward[2] * ss,
  ];
  // Rotate the up and forward vectors about the axle by the spin angle.
  const axleUp = axle[0] * up[0] + axle[1] * up[1] + axle[2] * up[2];
  const upPerp = [
    up[0] - axle[0] * axleUp,
    up[1] - axle[1] * axleUp,
    up[2] - axle[2] * axleUp,
  ];
  const crossUp = [
    axle[1] * upPerp[2] - axle[2] * upPerp[1],
    axle[2] * upPerp[0] - axle[0] * upPerp[2],
    axle[0] * upPerp[1] - axle[1] * upPerp[0],
  ];
  const spinUp = [
    upPerp[0] * cg + crossUp[0] * sg,
    upPerp[1] * cg + crossUp[1] * sg,
    upPerp[2] * cg + crossUp[2] * sg,
  ];
  const axleForward = axle[0] * forward[0] + axle[1] * forward[1] + axle[2] * forward[2];
  const forwardPerp = [
    forward[0] - axle[0] * axleForward,
    forward[1] - axle[1] * axleForward,
    forward[2] - axle[2] * axleForward,
  ];
  const crossForward = [
    axle[1] * forwardPerp[2] - axle[2] * forwardPerp[1],
    axle[2] * forwardPerp[0] - axle[0] * forwardPerp[2],
    axle[0] * forwardPerp[1] - axle[1] * forwardPerp[0],
  ];
  const spinForward = [
    forwardPerp[0] * cg + crossForward[0] * sg,
    forwardPerp[1] * cg + crossForward[1] * sg,
    forwardPerp[2] * cg + crossForward[2] * sg,
  ];
  out[0] = axle[0];
  out[1] = axle[1];
  out[2] = axle[2];
  out[3] = 0;
  out[4] = spinUp[0];
  out[5] = spinUp[1];
  out[6] = spinUp[2];
  out[7] = 0;
  out[8] = spinForward[0];
  out[9] = spinForward[1];
  out[10] = spinForward[2];
  out[11] = 0;
  out[12] = position[0];
  out[13] = position[1];
  out[14] = position[2];
  out[15] = 1;
  return out;
}

// The rigid transform for a car facing along its heading, with no banking.
export function mat4car(out, theta, x, y, z) {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  out[0] = sin;
  out[1] = 0;
  out[2] = -cos;
  out[3] = 0;
  out[4] = 0;
  out[5] = 1;
  out[6] = 0;
  out[7] = 0;
  out[8] = cos;
  out[9] = 0;
  out[10] = sin;
  out[11] = 0;
  out[12] = x;
  out[13] = y;
  out[14] = z;
  out[15] = 1;
  return out;
}

// A transform that only turns something about the vertical axis.
export function mat4yaw(out, theta, x, y, z) {
  const cos = Math.cos(theta);
  const sin = Math.sin(theta);
  out[0] = cos;
  out[1] = 0;
  out[2] = -sin;
  out[3] = 0;
  out[4] = 0;
  out[5] = 1;
  out[6] = 0;
  out[7] = 0;
  out[8] = sin;
  out[9] = 0;
  out[10] = cos;
  out[11] = 0;
  out[12] = x;
  out[13] = y;
  out[14] = z;
  out[15] = 1;
  return out;
}
