// The entry point: build the world, run the loop, draw the frames.
//
// The simulation advances in fixed 1/60 s steps so that a shot taken from the
// same seed is always the same frame. Everything the game needs is in this
// folder: no network request, no library, no asset files.
//
// ?shot=start|race|finish|results (with &seed=N) stages that scene instead of
// running the loop, paints it and sets window.__shotReady for the screenshot
// tool.

import { CAMERA, CAR_STYLE, DRIVERS, FIXED_STEP, HANDLING } from './config.js';
import { AiDriver, buildCarBody, buildWheel } from './car.js';
import { Audio } from './audio.js';
import { Gl } from './gl.js';
import { Hud } from './hud.js';
import { Input } from './input.js';
import { Race } from './race.js';
import { Renderer } from './renderer.js';
import { ContactShadows, SkidMarks, Smoke } from './fx.js';
import { damp, makeRandom, mat4, mat4Basis, mat4Wheel } from './math.js';
import { stageShot } from './shots.js';
import { Track } from './track.js';

const MAX_FRAME = 0.25;

// Damp three numbers towards a target, frame-rate independently.
function damp3(current, target, rate, dt) {
  const t = 1 - Math.exp(-rate * dt);
  return [
    current[0] + (target[0] - current[0]) * t,
    current[1] + (target[1] - current[1]) * t,
    current[2] + (target[2] - current[2]) * t,
  ];
}

export class Game {
  constructor(canvas, hudRoot, seed) {
    this.canvas = canvas;
    this.seed = seed >>> 0;
    this.gl = new Gl(canvas);
    this.renderer = new Renderer(this.gl);
    this.track = new Track();
    this.race = new Race(DRIVERS, this.track);
    this.hud = new Hud(hudRoot, this.race, this.track);
    this.camera = {
      position: [0, 6, 0],
      target: [0, 0, 0],
      fov: CAMERA.fov,
      offset: { yaw: 0, pitch: 0, zoom: 0 },
    };
    this.input = new Input(canvas, this.camera);
    this.audio = new Audio();
    this.skids = new SkidMarks(this.gl);
    // The shadow that sits under each car, so it does not float.
    this.contact = new ContactShadows(this.gl);
    // The smoke builds its own vertex array, so it wants the raw context.
    this.smoke = new Smoke(this.gl.gl);
    this.paused = false;
    this.countdownBeep = 0;
    this.model = mat4();
    this.wheelModel = mat4();
    this.buildMeshes();
    this.applySeed(this.seed);
  }

  // One mesh per car body, one shared wheel, and the circuit's five parts.
  buildMeshes() {
    const gl = this.gl;
    const track = this.track;
    this.meshes = {
      terrain: gl.uploadMesh(track.meshes.terrain),
      road: gl.uploadMesh(track.meshes.road),
      markings: gl.uploadMesh(track.meshes.markings),
      kerbs: gl.uploadMesh(track.meshes.kerbs),
      props: gl.uploadMesh(track.meshes.props),
      wheel: gl.uploadMesh(buildWheel()),
      bodies: this.race.cars.map((car) => gl.uploadMesh(buildCarBody(car.driver.colour, car.driver.trim))),
    };
  }

  // The seed decides the order on the grid, so a seeded shot always looks the
  // same and different seeds give different grids.
  applySeed(seed) {
    const random = makeRandom(seed || 1);
    const slots = this.race.cars.map((car, index) => index);
    for (let i = slots.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      const swap = slots[i];
      slots[i] = slots[j];
      slots[j] = swap;
    }
    this.race.cars.forEach((car, index) => car.reset(slots[index]));
    this.race.updateOrder();
  }

  // The player's car, as the opponents drive it.
  playerAutopilot() {
    const player = this.race.player;
    if (!player.shotDriver) {
      player.shotDriver = new AiDriver(player, this.track, 0.97);
    }
    return player.shotDriver;
  }

  // One simulation step: the race, then the effects that follow from it.
  step(dt, controls) {
    this.race.step(dt, controls);
    this.updateEffects(dt);
  }

  // Skid marks and tyre smoke, driven by how hard the car is sliding.
  updateEffects(dt) {
    for (const car of this.race.cars) {
      const slip = Math.max(0, car.slip - HANDLING.driftThreshold * 0.6);
      const strength = Math.min(1, slip * 2.2);
      const wheels = this.wheelPositions(car);
      for (let index = 0; index < wheels.length; index += 1) {
        const wheel = wheels[index];
        if (index >= 2) {
          this.skids.record(
            `${car.number}:${index}`,
            wheel.position[0],
            wheel.position[1] - CAR_STYLE.wheelRadius,
            wheel.position[2],
            car.heading,
            CAR_STYLE.wheelWidth + 0.1,
            strength,
          );
        }
        if (strength > 0.22 && car.speed > 12) {
          this.smoke.spawn(wheel.position[0], wheel.position[1] - 0.25, wheel.position[2], strength);
        }
      }
    }
    this.smoke.update(dt);
  }

  // Where the four wheels are, in world space.
  wheelPositions(car) {
    const halfTrack = CAR_STYLE.trackWidth / 2;
    const front = HANDLING.wheelbase * HANDLING.frontAxleShare;
    const rear = HANDLING.wheelbase - front;
    const radius = CAR_STYLE.wheelRadius;
    const out = [];
    const offsets = [
      [front, halfTrack],
      [front, -halfTrack],
      [-rear, halfTrack],
      [-rear, -halfTrack],
    ];
    for (const [along, across] of offsets) {
      const position = [
        car.x + car.forward[0] * along + car.left[0] * across + car.up[0] * radius,
        car.y + car.forward[1] * along + car.left[1] * across + car.up[1] * radius,
        car.z + car.forward[2] * along + car.left[2] * across + car.up[2] * radius,
      ];
      out.push({ position, steer: along > 0 ? car.steerAngle : 0, spin: car.wheelSpin });
    }
    return out;
  }

  // The chase camera: behind and above the car, looking down the road.
  updateCamera(dt) {
    const car = this.race.player;
    const offset = this.input.cameraOffset(dt);
    const heading = car.heading + offset.yaw;
    const forward = [Math.cos(heading), 0, Math.sin(heading)];
    const distance = CAMERA.chaseDistance + offset.zoom;
    const height = CAMERA.chaseHeight + offset.pitch * 7;
    const wanted = [
      car.x - forward[0] * distance,
      car.y + height,
      car.z - forward[2] * distance,
    ];
    const look = [
      car.x + forward[0] * CAMERA.lookAhead,
      car.y + 1.7,
      car.z + forward[2] * CAMERA.lookAhead,
    ];
    this.camera.position = damp3(this.camera.position, wanted, 8, dt);
    this.camera.target = damp3(this.camera.target, look, 11, dt);
    this.camera.fov = CAMERA.fov + Math.min(car.speedKph * 0.11, 13);
  }

  // A fixed camera on the grid, looking down the straight at the gantry.
  gridCamera() {
    const track = this.track;
    const start = track.startIndex;
    const behind = (start - 28 + track.centre.length * 2) % track.centre.length;
    const eye = track.pointAt(behind, 0);
    const look = track.pointAt(start - 10, 0);
    this.camera.position = [eye[0], eye[1] + 4.6, eye[2]];
    this.camera.target = [look[0], look[1] + 1.2, look[2]];
    this.camera.fov = 46;
  }

  // Draw one frame: shadows first, then the world, then the transparent bits.
  render() {
    const gl = this.gl;
    const renderer = this.renderer;
    const player = this.race.player;
    const size = gl.resize();
    const aspect = size.width / size.height;

    renderer.setCamera(this.camera, aspect);
    renderer.beginShadowPass([player.x, player.y, player.z]);
    for (let index = 0; index < this.race.cars.length; index += 1) {
      const car = this.race.cars[index];
      renderer.drawShadowCaster(this.meshes.bodies[index], this.carMatrix(car));
      const wheels = this.wheelPositions(car);
      for (const wheel of wheels) {
        renderer.drawShadowCaster(this.meshes.wheel, this.wheelMatrix(car, wheel));
      }
    }
    renderer.drawShadowCaster(this.meshes.props, renderer.identity);
    renderer.endShadowPass();

    renderer.beginScenePass(size.width, size.height);
    renderer.drawWorld(this.meshes.terrain);
    renderer.drawWorld(this.meshes.road);
    renderer.drawWorld(this.meshes.kerbs, { polygonOffset: true });
    renderer.drawWorld(this.meshes.markings, { polygonOffset: true });
    renderer.drawWorld(this.meshes.props);
    for (let index = 0; index < this.race.cars.length; index += 1) {
      const car = this.race.cars[index];
      renderer.drawSurface(this.meshes.bodies[index], this.carMatrix(car));
      const wheels = this.wheelPositions(car);
      for (const wheel of wheels) {
        renderer.drawSurface(this.meshes.wheel, this.wheelMatrix(car, wheel));
      }
    }

    this.skids.sync();
    this.contact.sync(this.race.cars);
    renderer.beginTransparentPass();
    renderer.drawWorld(this.skids.mesh);
    renderer.drawWorld(this.contact.mesh);
    this.smoke.sync();
    const basis = renderer.cameraBasis();
    renderer.drawParticles(this.smoke, basis.right, basis.up);
    renderer.endTransparentPass();
  }

  // The transform that places a car on the road, banking and all.
  carMatrix(car) {
    return mat4Basis(this.model, car.left, car.up, car.forward, [car.x, car.y, car.z]);
  }

  // The transform for one wheel: the car's axes, the steering, the spin.
  wheelMatrix(car, wheel) {
    return mat4Wheel(this.wheelModel, car.left, car.up, car.forward, wheel.steer, wheel.spin, wheel.position);
  }

  // Everything the HUD needs, and the messages the race raises.
  present(dt) {
    const race = this.race;
    const player = race.player;
    while (race.events.length > 0) {
      const event = race.events.shift();
      if (event.type === 'lap') {
        if (event.car === player) {
          this.hud.showBanner(`LAP ${event.lap} · ${race.formatTime(event.time)}`, 2.4);
          this.audio.lapChime();
        }
      } else if (event.type === 'finish') {
        if (event.car === player) {
          this.hud.showBanner('FINISH', 3.4);
          this.audio.finishFanfare();
        }
      } else if (event.type === 'raceOver') {
        this.hud.showBanner('RACE OVER', 3.4);
      } else if (event.type === 'go') {
        this.audio.countdownBeep(true);
      }
    }
    this.hud.update(dt, player);
    this.hud.updateOverlays(player);
    this.audio.update(player, this.lastThrottle || 0, player.speed);
  }
}

// The countdown beeps as the numbers change.
function watchCountdown(game) {
  const race = game.race;
  if (race.state !== 'countdown') return;
  const number = Math.ceil(race.countdown);
  if (number !== game.countdownBeep && number > 0) {
    game.countdownBeep = number;
    game.audio.countdownBeep(false);
  }
}

// The live game: keyboard and mouse, one fixed-step loop.
function runGame(game) {
  let accumulator = 0;
  let last = performance.now();
  const unlock = () => game.audio.start();
  window.addEventListener('pointerdown', unlock, { once: true });
  window.addEventListener('keydown', unlock, { once: true });

  function frame(now) {
    requestAnimationFrame(frame);
    accumulator += Math.min((now - last) / 1000, MAX_FRAME);
    last = now;

    if (game.input.takeRestart()) {
      game.race.reset();
      game.applySeed(game.seed);
      game.skids.clear();
      game.paused = false;
    }
    if (game.input.takePause()) game.paused = !game.paused;

    const controls = game.input.controls();
    game.lastThrottle = controls.throttle;
    if (!game.paused) {
      while (accumulator >= FIXED_STEP) {
        game.step(FIXED_STEP, controls);
        accumulator -= FIXED_STEP;
      }
    } else {
      accumulator = 0;
    }
    watchCountdown(game);
    game.updateCamera(FIXED_STEP);
    game.present(FIXED_STEP);
    game.render();
  }
  requestAnimationFrame(frame);
}

// A screenshot scene: stage it, paint it, say the frame is ready.
function runShot(name, game) {
  stageShot(name, game);
  let painted = 0;
  function paint() {
    game.present(FIXED_STEP);
    game.render();
    painted += 1;
    if (painted < 3) requestAnimationFrame(paint);
    else window.__shotReady = true;
  }
  requestAnimationFrame(paint);
}

const params = new URLSearchParams(window.location.search);
const shot = params.get('shot');
const seedParam = Number.parseInt(params.get('seed') ?? '1', 10);
const seed = Number.isInteger(seedParam) ? seedParam : 1;

try {
  const canvas = document.getElementById('view');
  const hudRoot = document.getElementById('hud');
  const game = new Game(canvas, hudRoot, seed);
  if (shot) runShot(shot, game);
  else runGame(game);
  window.__game = game;
} catch (error) {
  const hudRoot = document.getElementById('hud');
  if (hudRoot) {
    hudRoot.innerHTML = `<div class="fatal"><h2>The game could not start</h2><p>${String(error && error.message ? error.message : error)}</p></div>`;
  }
  window.__shotError = String(error && error.stack ? error.stack : error);
  window.__shotReady = true;
}
