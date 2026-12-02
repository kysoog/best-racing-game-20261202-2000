// The race itself: the countdown, the laps, the timing, the running order and
// the results board at the end.
//
// The lap rule is the one real racing uses. The grid sits behind the start
// line, so the first time a car crosses the line it completes lap one; the
// race is over when a car has crossed it three times.

import { RACE } from './config.js';
import { Car } from './car.js';

export const RaceState = {
  COUNTDOWN: 'countdown',
  RUNNING: 'running',
  FINISHED: 'finished',
};

export class Race {
  constructor(drivers, track) {
    this.drivers = drivers;
    this.track = track;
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
      this.clock += dt;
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
      // The race is over once the player is home and two cars are in.
      const player = this.player;
      if (player.finished && this.finishOrder.length >= 2) {
        this.state = RaceState.FINISHED;
        this.events.push({ type: 'raceOver' });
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
