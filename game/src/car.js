// The cars: the low-poly body, the physics that makes them slide, and the
// driver logic the opponents use.
//
// Frame convention, shared with the track and the maths module:
//   forward = (cos theta, 0, sin theta)
//   right   = forward x up   = (-sin theta, 0, cos theta)
//   left    = up x forward   = ( sin theta, 0, -cos theta)
// Increasing theta turns the nose to the right. The car's own mesh is built
// with +z forward, +y up and +x to the LEFT, so every model matrix that
// places it in the world is a proper rotation.
//
// The handling model is a dynamic bicycle model with a friction circle at
// each axle. Working in body axes (forward, right) with the yaw rate omega
// positive when turning right:
//
//   alpha_front = (vLat + a * omega) / v - delta      (delta = steer, right +)
//   alpha_rear  = (vLat - b * omega) / v
//   F_front     = -C_front * alpha_front             (force to the right)
//   F_rear      = -C_rear  * alpha_rear
//   m * (vLong' - vLat * omega) = F_long
//   m * (vLat'  + vLong * omega) = F_front + F_rear
//   I * omega' = a * F_front - b * F_rear
//
// Understeer, oversteer, countersteer and drift all fall out of those four
// lines, so nothing about the handling is scripted.

import { CAR_STYLE, CIRCUIT, HANDLING, PALETTE } from './config.js';
import { clamp, damp, makeRandom } from './math.js';
import { MeshBuilder } from './mesh.js';

const GRAVITY = 9.81;

// A wedge-shaped box: front and back each have a width, a floor and a roof.
function taperedBox(builder, front, back, colour, topColour = null) {
  const [frontWidth, frontBottom, frontTop] = front;
  const [backWidth, backBottom, backTop] = back;
  const roof = topColour || colour;
  const zb = 0.55;
  const zf = 0.55;
  const c = {
    frontTopLeft: [-frontWidth, frontTop, zf],
    frontTopRight: [frontWidth, frontTop, zf],
    frontBottomLeft: [-frontWidth * 0.86, frontBottom, zf],
    frontBottomRight: [frontWidth * 0.86, frontBottom, zf],
    backTopLeft: [-backWidth, backTop, -zb],
    backTopRight: [backWidth, backTop, -zb],
    backBottomLeft: [-backWidth * 0.9, backBottom, -zb],
    backBottomRight: [backWidth * 0.9, backBottom, -zb],
  };
  builder.quad(c.frontTopLeft, c.frontTopRight, c.backTopRight, c.backTopLeft, roof);
  builder.quad(c.backBottomLeft, c.backBottomRight, c.frontBottomRight, c.frontBottomLeft, colour);
  builder.quad(c.frontBottomLeft, c.frontBottomRight, c.frontTopRight, c.frontTopLeft, colour);
  builder.quad(c.backBottomRight, c.backBottomLeft, c.backTopLeft, c.backTopRight, colour);
  builder.quad(c.frontBottomRight, c.backBottomRight, c.backTopRight, c.frontTopRight, colour);
  builder.quad(c.backBottomLeft, c.frontBottomLeft, c.frontTopLeft, c.backTopLeft, colour);
}

// The shell of a car: floor, engine cover, cockpit, wings and lamps.
// Built with +z forward, +y up and +x to the left.
export function buildCarBody(colour, trim) {
  const builder = new MeshBuilder();
  const halfWidth = CAR_STYLE.width / 2;
  // The main tub.
  taperedBox(builder, [halfWidth * 0.86, 0.12, 0.66], [halfWidth * 0.98, 0.1, 0.72], colour);
  // The nose, lower and narrower.
  taperedBox(builder, [halfWidth * 0.42, 0.08, 0.4], [halfWidth * 0.86, 0.12, 0.66], colour);
  // The engine cover and the roll hoop behind the cockpit.
  taperedBox(builder, [halfWidth * 0.5, 0.3, 0.62], [halfWidth * 0.9, 0.12, 0.7], trim);
  // The cockpit opening.
  builder.box([-0.4, 0.62, -0.5], [0.4, 0.68, 0.55], [0.06, 0.06, 0.08, 1]);
  // The windscreen, a shallow wedge of glass.
  builder.quad(
    [-0.36, 0.68, 0.5],
    [0.36, 0.68, 0.5],
    [0.3, 1.0, 0.16],
    [-0.3, 1.0, 0.16],
    [PALETTE.glass[0], PALETTE.glass[1], PALETTE.glass[2], 1],
  );
  builder.quad(
    [-0.3, 1.0, 0.16],
    [0.3, 1.0, 0.16],
    [0.34, 1.0, -0.42],
    [-0.34, 1.0, -0.42],
    [PALETTE.glass[0], PALETTE.glass[1], PALETTE.glass[2], 1],
  );
  // Side mirrors.
  for (const side of [-1, 1]) {
    builder.box([side * 0.42 - 0.07, 0.72, 0.18], [side * 0.42 + 0.07, 0.8, 0.34], trim);
  }
  // Front splitter and rear wing.
  builder.box([-halfWidth * 0.98, 0.02, 1.98], [halfWidth * 0.98, 0.08, 2.24], trim);
  builder.box([-halfWidth * 0.86, 0.86, -2.06], [halfWidth * 0.86, 0.94, -1.94], trim);
  for (const side of [-1, 1]) {
    builder.box([side * halfWidth * 0.86 - 0.04, 0.62, -2.08], [side * halfWidth * 0.86 + 0.04, 0.96, -1.92], trim);
  }
  // Lamps: a pair of pale ones at the front, red at the back.
  for (const side of [-1, 1]) {
    builder.box([side * 0.42 - 0.14, 0.34, 2.06], [side * 0.42 + 0.14, 0.46, 2.12], [0.92, 0.9, 0.78, 1]);
    builder.box([side * 0.4 - 0.13, 0.44, -2.16], [side * 0.4 + 0.13, 0.54, -2.11], [0.72, 0.12, 0.08, 1]);
  }
  // Exhausts.
  for (const side of [-1, 1]) {
    builder.box([side * 0.22 - 0.06, 0.3, -2.2], [side * 0.22 + 0.06, 0.38, -2.14], [0.3, 0.3, 0.32, 1]);
  }
  return builder;
}

// One wheel: a tyre with lighter rims, built along the x axis.
export function buildWheel() {
  const builder = new MeshBuilder();
  const radius = CAR_STYLE.wheelRadius;
  const half = CAR_STYLE.wheelWidth / 2;
  builder.cylinderX([0, 0, 0], radius, half, 12, [PALETTE.tyre[0], PALETTE.tyre[1], PALETTE.tyre[2], 1]);
  builder.cylinderX([half * 0.72, 0, 0], radius * 0.62, half * 0.3, 10, [0.55, 0.55, 0.57, 1]);
  builder.cylinderX([-half * 0.72, 0, 0], radius * 0.62, half * 0.3, 10, [0.4, 0.4, 0.42, 1]);
  return builder;
}

// The opponent driver: it aims at the racing line, brakes for the corners
// and tries not to drive into the car in front.
export class AiDriver {
  constructor(car, track, skill) {
    this.car = car;
    this.track = track;
    this.skill = skill;
    this.random = makeRandom(1000 + Math.round(skill * 10000));
    this.wobble = 0;
  }

  update(dt) {
    const car = this.car;
    const track = this.track;
    const index = car.trackIndex;
    const speed = Math.max(car.speed, 0.001);
    const lookAhead = 7 + speed * 0.72;
    const targetIndex = track.sampleAhead(index, lookAhead);
    const target = track.pointAt(targetIndex, track.racingOffset[targetIndex]);

    const forwardX = Math.cos(car.heading);
    const forwardZ = Math.sin(car.heading);
    // right = forward x up = (-sin, 0, cos) with up = +y
    const rightX = -forwardZ;
    const rightZ = forwardX;
    const toTargetX = target[0] - car.x;
    const toTargetZ = target[2] - car.z;
    const ahead = toTargetX * forwardX + toTargetZ * forwardZ;
    const across = toTargetX * rightX + toTargetZ * rightZ;
    let steer = Math.atan2(across, Math.max(ahead, 0.5)) * 2.1;

    // A slow wander so the cars do not all drive on rails.
    this.wobble += dt;
    steer += Math.sin(this.wobble * 0.7 + car.number) * 0.035;

    // Slow down for the corner that is coming up.
    let targetSpeed = HANDLING.topSpeed * this.skill;
    for (let step = 1; step <= 12; step += 1) {
      const aheadIndex = track.sampleAhead(index, step * 9);
      const curvature = Math.abs(track.curvature[aheadIndex]);
      if (curvature < 1e-4) continue;
      const radius = 1 / curvature;
      const cornerSpeed = Math.sqrt(HANDLING.grip * GRAVITY * radius * this.skill * 0.92);
      const distance = step * 9;
      const allowed = Math.sqrt(cornerSpeed * cornerSpeed + 2 * 9 * distance);
      if (allowed < targetSpeed) targetSpeed = allowed;
    }

    // Keep clear of the car in front.
    const blocker = this.findBlocker();
    if (blocker && blocker.gap < 12) {
      const side = Math.sign(blocker.lateral) || 1;
      steer += side * 0.22 * (1 - blocker.gap / 12);
      targetSpeed = Math.min(targetSpeed, blocker.speed + 3);
    }

    // Off the tarmac: ease off and steer back on.
    if (car.offRoad) {
      targetSpeed = Math.min(targetSpeed, 22);
      steer += clamp(-car.lateral * 0.16, -0.6, 0.6);
    }

    const error = targetSpeed - speed;
    let throttle = 0;
    let brake = 0;
    if (error > 0.4) throttle = clamp(error * 0.5, 0, 1);
    else if (error < -1.2) brake = clamp(-error * 0.28, 0, 1);

    return { throttle, brake, steer: clamp(steer, -1, 1), handbrake: false };
  }

  // The nearest car in front, within a narrow cone.
  findBlocker() {
    const car = this.car;
    let best = null;
    for (const other of car.race.cars) {
      if (other === car) continue;
      const dx = other.x - car.x;
      const dz = other.z - car.z;
      const distance = Math.hypot(dx, dz);
      if (distance > 22 || distance < 0.01) continue;
      const forwardX = Math.cos(car.heading);
      const forwardZ = Math.sin(car.heading);
      const along = dx * forwardX + dz * forwardZ;
      if (along < 0.5) continue;
      const across = dx * -forwardZ + dz * forwardX;
      if (Math.abs(across) > 3.2) continue;
      if (!best || distance < best.gap) {
        best = { gap: distance, speed: other.speed, lateral: across };
      }
    }
    return best;
  }
}

// A car in the race: the state, the physics and the way it is drawn.
export class Car {
  constructor(driver, track, race) {
    this.driver = driver;
    this.name = driver.name;
    this.number = driver.number;
    this.colour = driver.colour;
    this.track = track;
    this.race = race;
    this.isPlayer = Boolean(driver.player);
    this.ai = this.isPlayer ? null : new AiDriver(this, track, driver.skill);
    this.reset(0);
  }

  // Put the car on the grid, facing along the track.
  reset(gridSlot) {
    const track = this.track;
    const row = Math.floor(gridSlot / 2);
    const side = gridSlot % 2 === 0 ? 1 : -1;
    const index = (track.startIndex - 5 - row * 4 + track.centre.length * 2) % track.centre.length;
    const lateral = side * 2.1;
    const point = track.pointAt(index, lateral);
    this.x = point[0];
    this.z = point[2];
    this.y = track.heightAt(index, lateral);
    this.heading = track.headingAt(index);
    this.vLong = 0;
    this.vLat = 0;
    this.yawRate = 0;
    this.steerAngle = 0;
    this.speed = 0;
    this.speedKph = 0;
    this.slip = 0;
    this.drifting = false;
    this.wheelSpin = 0;
    this.trackIndex = index;
    this.lateral = lateral;
    this.offRoad = false;
    this.surfaceGrip = 1;
    this.progress = track.arcLengthAt(index);
    this.crossings = 0;
    this.lap = 0;
    this.lapTimes = [];
    this.lastLap = null;
    this.bestLap = null;
    this.lapStartTime = 0;
    this.finishTime = null;
    this.finished = false;
    this.position = gridSlot + 1;
    this.up = [0, 1, 0];
    this.left = [0, 0, -1];
    this.forward = [1, 0, 0];
    this.right = [0, 0, 1];
  }

  // Where the car is on the ribbon, and how far along the lap it has come.
  updateProgress() {
    const found = this.track.locate(this.x, this.z, this.trackIndex);
    this.trackIndex = found.index;
    this.lateral = found.lateral;
    const half = CIRCUIT.halfWidth;
    this.offRoad = Math.abs(found.lateral) > half;
    this.surfaceGrip = this.offRoad ? HANDLING.gripSand : 1;
    // Sit on the road surface, following the bank and the camber.
    this.y = this.track.heightAt(found.index, clamp(found.lateral, -half - 2, half + 2));
  }

  // One physics step of the bicycle model.
  step(dt, controls) {
    const throttle = clamp(controls.throttle || 0, 0, 1);
    const brake = clamp(controls.brake || 0, 0, 1);
    const steerInput = clamp(controls.steer || 0, -1, 1);
    const handbrake = Boolean(controls.handbrake);

    const wheelbase = HANDLING.wheelbase;
    const frontAxle = wheelbase * HANDLING.frontAxleShare;
    const rearAxle = wheelbase - frontAxle;
    const mass = HANDLING.mass;
    const inertia = HANDLING.inertia;

    // Steering: less lock the faster you go.
    const steerLimit = HANDLING.maxSteer / (1 + this.speed * HANDLING.steerSpeedFalloff);
    this.steerAngle = damp(this.steerAngle, steerInput * steerLimit, 14, dt);

    // The grip under the tyres.
    const gripBase = HANDLING.grip * this.surfaceGrip;
    const frontGrip = gripBase * (handbrake ? 0.85 : 1);
    const rearGrip = gripBase * (handbrake ? HANDLING.handbrakeGrip : 1);
    const frontLoad = (mass * GRAVITY * rearAxle) / wheelbase;
    const rearLoad = (mass * GRAVITY * frontAxle) / wheelbase;
    const frontMax = frontGrip * frontLoad;
    const rearMax = rearGrip * rearLoad;

    // Longitudinal forces.
    const v = this.vLong;
    let drive = 0;
    if (throttle > 0) {
      drive = throttle * Math.min(HANDLING.enginePower / Math.max(Math.abs(v), 9), 9000);
    }
    let brakeForce = 0;
    if (brake > 0) {
      if (v > 0.6) {
        brakeForce = -brake * Math.min(HANDLING.brakePower / Math.max(Math.abs(v), 9), 16000);
      } else {
        drive = -brake * Math.min(HANDLING.reversePower / Math.max(Math.abs(v), 6), 5000);
      }
    }
    const drag = -HANDLING.drag * v * Math.abs(v);
    const rolling = -HANDLING.rolling * Math.sign(v) * Math.min(1, Math.abs(v) / 2);
    let longitudinal = drive + brakeForce + drag + rolling;

    // Slip angles at both axles.
    const reference = Math.max(Math.abs(v), 2.5);
    const alphaFront = (this.vLat + frontAxle * this.yawRate) / reference - this.steerAngle;
    const alphaRear = (this.vLat - rearAxle * this.yawRate) / reference;
    let frontForce = -HANDLING.frontStiffness * alphaFront;
    let rearForce = -HANDLING.rearStiffness * alphaRear;

    // Friction circle: the tyres cannot push harder than they grip.
    const frontLimit = Math.sqrt(Math.max(0, frontMax * frontMax - longitudinal * longitudinal * 0.3));
    const rearLimit = Math.sqrt(Math.max(0, rearMax * rearMax - longitudinal * longitudinal * 0.3));
    frontForce = clamp(frontForce, -frontLimit, frontLimit);
    rearForce = clamp(rearForce, -rearLimit, rearLimit);
    if (handbrake) rearForce *= 0.35;
    longitudinal = clamp(longitudinal, -rearLimit * 1.1, rearLimit * 1.1);

    // Body accelerations, in the forward/right frame.
    const lateralForce = frontForce * Math.cos(this.steerAngle) + rearForce;
    const accLong = longitudinal / mass + this.vLat * this.yawRate;
    const accLat = lateralForce / mass - this.vLong * this.yawRate;
    const yawAcceleration = (frontAxle * frontForce - rearAxle * rearForce) / inertia
      - HANDLING.yawDamping * this.yawRate;

    this.vLong += accLong * dt;
    this.vLat += accLat * dt;
    this.yawRate += yawAcceleration * dt;
    this.heading += this.yawRate * dt;
    this.wheelSpin += (this.vLong / CAR_STYLE.wheelRadius) * dt;

    // Back to the world: forward = (cos, 0, sin), right = (-sin, 0, cos).
    const cos = Math.cos(this.heading);
    const sin = Math.sin(this.heading);
    const worldX = this.vLong * cos - this.vLat * sin;
    const worldZ = this.vLong * sin + this.vLat * cos;
    this.x += worldX * dt;
    this.z += worldZ * dt;

    this.speed = Math.hypot(worldX, worldZ);
    this.speedKph = this.speed * 3.6;

    // How much the tyres are complaining.
    this.slip = Math.max(Math.abs(alphaFront), Math.abs(alphaRear));
    this.drifting = this.slip > HANDLING.driftThreshold && this.speed > 6;

    // The car's own axes, taken from the road so it banks with the circuit.
    const found = this.track.locate(this.x, this.z, this.trackIndex);
    const roadUp = this.track.up[found.index];
    const forward = [cos, 0, sin];
    // left = up x forward
    const left = [
      roadUp[1] * forward[2] - roadUp[2] * forward[1],
      roadUp[2] * forward[0] - roadUp[0] * forward[2],
      roadUp[0] * forward[1] - roadUp[1] * forward[0],
    ];
    const leftLength = Math.hypot(left[0], left[1], left[2]) || 1;
    this.up = roadUp;
    this.forward = forward;
    this.left = [left[0] / leftLength, left[1] / leftLength, left[2] / leftLength];
    this.right = [
      this.forward[1] * this.up[2] - this.forward[2] * this.up[1],
      this.forward[2] * this.up[0] - this.forward[0] * this.up[2],
      this.forward[0] * this.up[1] - this.forward[1] * this.up[0],
    ];
  }
}
