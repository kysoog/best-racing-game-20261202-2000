// The race itself: the countdown, the laps, the timing, the running order and
// the results board at the end.
//
// The lap rule is the one real racing uses. The grid sits behind the start
// line, so the first crossing of the line starts lap one and the clock for
// that lap; every crossing after that completes a lap. The race is over when
// a car has completed all three.

import { RACE } from './config.js';
import { Car } from './car.js';

export const RaceState = {
  COUNTDOWN: 'countdown',
  RUNNING: 'running',
  FINISHED: 'finished',
};

// How long the flag stays out after the winner is home before the results
// come up: the cars slow down over the line and the finish banner has to be
// readable before the board covers the screen.
const FINISH_DELAY = 2.5;

export class Race {
  constructor(drivers, track) {
    this.drivers = drivers;
    this.track = track;
    this.laps = RACE.laps;
    this.cars = drivers.map((driver) => new Car(driver, track, this));
    this.reset();
  }

  get player() {
    return this.cars.find((car) => car.isPlayer) || this.cars[0];
  }

  reset() {
    this.state = RaceState.COUNTDOWN;
    this.clock = 0;
    this.countdown = RACE.countdownSeconds;
    this.events = [];
    this.finishOrder = [];
    this.finishDelay = null;
    this.ranked = [...this.cars];
    for (let i = 0; i < this.cars.length; i += 1) {
      this.cars[i].reset(i);
      this.cars[i].position = i + 1;
    }
    this.updateOrder();
  }

  // One step of the race clock: the countdown first, then the cars.
  step(dt, controlsFor) {
    if (this.state === RaceState.COUNTDOWN) {
      this.countdown -= dt;
      if (this.countdown <= 0) {
        this.countdown = 0;
        this.state = RaceState.RUNNING;
        this.events.push({ type: 'go' });
        for (const car of this.cars) car.lapStartTime = this.clock;
      }
      return;
    }

    this.clock += dt;

    for (const car of this.cars) {
      const controls = car.isPlayer ? controlsFor(car) : car.ai.update(dt);
      car.step(dt, controls);
      car.updateProgress();
      this.checkLap(car);
    }

    if (this.state === RaceState.RUNNING) {
      for (const car of this.cars) {
        if (car.finished || car.lap < this.laps) continue;
        car.finished = true;
        car.finishTime = this.clock;
        this.finishOrder.push(car);
        this.events.push({ type: 'finish', car });
      }
      // The race is over once the player is home and two cars are in, but
      // the board waits for the flag to have been out a moment.
      const player = this.player;
      if (player.finished && this.finishOrder.length >= 2) {
        if (this.finishDelay === null) this.finishDelay = FINISH_DELAY;
        this.finishDelay -= dt;
        if (this.finishDelay <= 0) {
          this.state = RaceState.FINISHED;
          this.events.push({ type: 'raceOver' });
        }
      }
    }

    this.updateOrder();
  }

  // A lap is counted when a car crosses the start line going forwards.
  checkLap(car) {
    const length = this.track.length;
    const previous = car.previousProgress;
    const current = car.progress;
    car.previousProgress = current;
    if (previous === undefined) return;
    if (!(previous > length * 0.75 && current < length * 0.25 && car.speed > 2)) return;

    // The grid is behind the line, so the first crossing does not finish a
    // lap: it starts one, and the clock for lap one starts there.
    if (!car.onFirstLap) {
      car.onFirstLap = true;
      car.lapStartTime = this.clock;
      return;
    }

    const lapTime = this.clock - car.lapStartTime;
    car.lapStartTime = this.clock;
    car.lap += 1;
    car.lapTimes.push(lapTime);
    car.lastLap = lapTime;
    if (car.bestLap === null || lapTime < car.bestLap) car.bestLap = lapTime;
    this.events.push({ type: 'lap', car, lap: car.lap, time: lapTime });
  }

  // The running order, based on how far round the loop each car is.
  updateOrder() {
    const ranked = [...this.cars].sort((a, b) => {
      if (a.finished && b.finished) return a.finishTime - b.finishTime;
      if (a.finished) return -1;
      if (b.finished) return 1;
      const aTotal = a.lap * this.track.length + a.progress;
      const bTotal = b.lap * this.track.length + b.progress;
      return bTotal - aTotal;
    });
    for (let i = 0; i < ranked.length; i += 1) ranked[i].position = i + 1;
    this.ranked = ranked;
  }

  // A lap time as minutes, seconds and thousandths.
  formatTime(seconds) {
    if (seconds === null || seconds === undefined) return '--:--.---';
    const minutes = Math.floor(seconds / 60);
    const rest = seconds - minutes * 60;
    const whole = Math.floor(rest);
    const thousandths = Math.floor((rest - whole) * 1000);
    return `${String(minutes).padStart(2, '0')}:${String(whole).padStart(2, '0')}.${String(thousandths).padStart(3, '0')}`;
  }

  // The gap to the car ahead, in seconds.
  gapTo(car) {
    const index = this.ranked.indexOf(car);
    if (index <= 0) return 0;
    const leader = this.ranked[index - 1];
    const leaderTotal = leader.lap * this.track.length + leader.progress;
    const total = car.lap * this.track.length + car.progress;
    const distance = Math.max(0, leaderTotal - total);
    return distance / Math.max(10, car.speed);
  }
}
