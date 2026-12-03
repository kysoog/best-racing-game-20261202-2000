// The screenshot scenes.
//
// Every scene is staged by driving the race forward in fixed 1/60 s steps
// with the clock frozen: no wall clock, no unseeded randomness, so the same
// scene and seed always give the same frame. The player's car is driven by
// the same driver the opponents use, so the cars in the picture are really
// racing rather than parked.
//
//   start   - the grid under the gantry, the countdown ticking down
//   race    - mid race, the HUD live, an opponent up the road
//   finish  - the player over the line with the banner up
//   results - the board at the end, with the best laps

import { FIXED_STEP } from './config.js';

// A hard stop, so a scene that never reaches its goal cannot hang the page.
const MAX_STEPS = 60 * 600;

// How far each scene runs before the frame is taken.
const SCENES = {
  start: { seconds: 0.7 },
  race: { seconds: 27 },
  finish: { until: 'finish' },
  results: { until: 'results' },
};

// One simulation step of the race, with the player's car on the autopilot.
function advance(game, driver) {
  game.step(FIXED_STEP, () => driver.update(FIXED_STEP));
}

// How good a moment this is for the mid-race shot: an opponent just up the
// road, the player on a quick stretch of track and moving.
function raceMoment(game) {
  const race = game.race;
  const player = race.player;
  if (race.state !== 'running') return -1;
  if (player.lap < 1) return -1;
  const forwardX = Math.cos(player.heading);
  const forwardZ = Math.sin(player.heading);
  let best = Infinity;
  for (const car of race.cars) {
    if (car === player) continue;
    const dx = car.x - player.x;
    const dz = car.z - player.z;
    const along = dx * forwardX + dz * forwardZ;
    const across = Math.abs(dx * -forwardZ + dz * forwardX);
    if (along < 8 || along > 34 || across > 9) continue;
    best = Math.min(best, along);
  }
  if (!Number.isFinite(best)) return -1;
  const curvature = Math.abs(game.track.curvature[player.trackIndex]);
  if (curvature > 0.006) return -1;
  if (player.speedKph < 55) return -1;
  // The closer the opponent is, the better the picture.
  return 100 - Math.abs(best - 16);
}

// Run the race forward until the predicate is happy, then hand back the
// number of steps it took. It gives up after the limit and says so.
function runUntil(game, driver, predicate, limit = MAX_STEPS) {
  for (let step = 0; step < limit; step += 1) {
    if (predicate()) return step;
    advance(game, driver);
  }
  return -1;
}

// Put the race back on the grid, with the same seed and the same order.
function rewind(game) {
  game.race.reset();
  game.applySeed(game.seed);
  game.skids.clear();
}

// A camera beside the line, looking back at the car as it comes over the
// chequer.
function finishCamera(game) {
  const track = game.track;
  const player = game.race.player;
  const index = (track.startIndex + 11) % track.centre.length;
  const eye = track.pointAt(index, 10.8);
  game.camera.position = [eye[0], eye[1] + 3.1, eye[2]];
  game.camera.target = [player.x, player.y + 0.9, player.z];
  game.camera.fov = 46;
}

// Stage one scene and leave the game ready to be painted.
export function stageShot(scene, game) {
  const plan = SCENES[scene] || SCENES.race;
  const race = game.race;
  const driver = game.playerAutopilot();
  let steps = 0;

  if (plan.until === 'finish') {
    // Drive on until the player is over the line, then a moment further so
    // the car is sitting on the chequer.
    steps = runUntil(game, driver, () => race.player.finished);
    for (let step = 0; step < 14; step += 1) advance(game, driver);
    finishCamera(game);
  } else if (plan.until === 'results') {
    steps = runUntil(game, driver, () => race.state === 'finished');
    for (let step = 0; step < 30; step += 1) advance(game, driver);
    for (let step = 0; step < 90; step += 1) game.updateCamera(FIXED_STEP);
  } else if (scene === 'race') {
    // Find a good moment first, then wind the race back and drive to it.
    const found = runUntil(game, driver, () => raceMoment(game) > 0);
    rewind(game);
    const again = game.playerAutopilot();
    // If the race never offers a good moment, drive on until the player is
    // on the second lap and moving, so the shot still shows the race.
    let target = found;
    if (target < 0) {
      target = runUntil(game, again, () => race.player.lap >= 1 && race.player.speedKph > 40);
    }
    if (target < 0) target = Math.round(SCENES.race.seconds / FIXED_STEP);
    for (let step = 0; step < target; step += 1) advance(game, again);
    for (let step = 0; step < 90; step += 1) game.updateCamera(FIXED_STEP);
    steps = target;
  } else {
    const count = Math.round((plan.seconds || 0) / FIXED_STEP);
    for (let step = 0; step < count; step += 1) advance(game, driver);
    game.gridCamera();
  }

  const player = race.player;
  const opponents = race.cars
    .filter((car) => car !== player)
    .map((car) => ({
      name: car.name,
      number: car.number,
      x: Number(car.x.toFixed(3)),
      z: Number(car.z.toFixed(3)),
      speedKph: Number(car.speedKph.toFixed(1)),
      lap: car.lap,
      position: car.position,
      offRoad: car.offRoad,
    }));
  window.__shotState = {
    scene,
    tick: steps,
    x: Number(player.x.toFixed(3)),
    z: Number(player.z.toFixed(3)),
    speed: Number(player.speedKph.toFixed(1)),
    lap: player.lap,
    raceState: race.state,
    clock: Number(race.clock.toFixed(3)),
    bestLap: player.bestLap === null ? null : Number(player.bestLap.toFixed(3)),
    opponents,
  };
}
