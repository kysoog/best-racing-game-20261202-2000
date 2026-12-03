// The heads-up display. Plain DOM elements over the canvas, so the numbers
// stay sharp when the picture is shrunk down, plus a canvas-drawn minimap.

import { PALETTE } from './config.js';

export class Hud {
  constructor(root, race, track) {
    this.root = root;
    this.race = race;
    this.track = track;
    this.elements = {};
    for (const node of root.querySelectorAll('[data-hud]')) {
      this.elements[node.dataset.hud] = node;
    }
    this.map = this.elements.minimap;
    this.mapContext = this.map.getContext('2d');
    this.bannerTimer = 0;
    this.bannerText = '';
    this.buildMapPath();
  }

  // The minimap outline, drawn once into an offscreen canvas. It is drawn at
  // the size of the canvas it goes on, so the course line cannot run off
  // the edge of the panel.
  buildMapPath() {
    const canvas = document.createElement('canvas');
    canvas.width = this.map.width;
    canvas.height = this.map.height;
    const context = canvas.getContext('2d');
    const points = this.track.centre;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const point of points) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minZ = Math.min(minZ, point[2]);
      maxZ = Math.max(maxZ, point[2]);
    }
    const padding = 22;
    const scale = Math.min(
      (canvas.width - padding * 2) / (maxX - minX),
      (canvas.height - padding * 2) / (maxZ - minZ),
    );
    const offsetX = (canvas.width - (maxX - minX) * scale) / 2;
    const offsetZ = (canvas.height - (maxZ - minZ) * scale) / 2;
    this.mapTransform = { scale, offsetX, offsetZ, minX, minZ };
    context.clearRect(0, 0, canvas.width, canvas.height);
    context.beginPath();
    for (let i = 0; i < points.length; i += 1) {
      const x = (points[i][0] - minX) * scale + offsetX;
      const y = (points[i][2] - minZ) * scale + offsetZ;
      if (i === 0) context.moveTo(x, y);
      else context.lineTo(x, y);
    }
    context.closePath();
    context.lineWidth = 9;
    context.strokeStyle = 'rgba(12, 14, 20, 0.85)';
    context.stroke();
    context.lineWidth = 5;
    context.strokeStyle = 'rgba(226, 232, 240, 0.9)';
    context.stroke();
    this.mapBase = canvas;
  }

  // Put a point from the world onto the minimap.
  toMap(x, z) {
    const { scale, offsetX, offsetZ, minX, minZ } = this.mapTransform;
    return [(x - minX) * scale + offsetX, (z - minZ) * scale + offsetZ];
  }

  // Draw the minimap with every car on it.
  drawMinimap(player) {
    const context = this.mapContext;
    const width = this.map.width;
    const height = this.map.height;
    context.clearRect(0, 0, width, height);
    context.drawImage(this.mapBase, 0, 0, width, height);
    // Start line marker: a short bar across the course, not a block that
    // sits on top of it.
    const start = this.track.centre[this.track.startIndex];
    const startPoint = this.toMap(start[0], start[2]);
    context.fillStyle = '#f4f4f4';
    context.fillRect(startPoint[0] - 4, startPoint[1] - 1, 8, 2);
    for (const car of this.race.cars) {
      const point = this.toMap(car.x, car.z);
      context.beginPath();
      context.arc(point[0], point[1], car.isPlayer ? 5 : 3.5, 0, Math.PI * 2);
      context.fillStyle = car.isPlayer ? '#ffb648' : `rgb(${Math.round(car.driver.colour[0] * 255)}, ${Math.round(car.driver.colour[1] * 255)}, ${Math.round(car.driver.colour[2] * 255)})`;
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = 'rgba(10, 12, 16, 0.9)';
      context.stroke();
    }
    void player;
  }

  // The running order, under the minimap: who is where and how far back.
  buildStandings() {
    const race = this.race;
    const leader = race.ranked[0];
    return race.ranked.map((car, index) => {
      let gap = 'LEADER';
      if (index > 0 && leader) {
        const metres = Math.max(0, leader.progress - car.progress);
        gap = `+${metres.toFixed(0)}m`;
      }
      return `<div class="row${car.isPlayer ? ' me' : ''}">`
        + `<span>${index + 1} ${car.name}</span>`
        + `<span class="gap">${gap}</span>`
        + '</div>';
    }).join('');
  }

  // A short message across the middle of the screen.
  showBanner(text, seconds = 2.2) {
    this.bannerText = text;
    this.bannerTimer = seconds;
    this.elements.banner.textContent = text;
    this.elements.banner.classList.add('visible');
  }

  update(dt, player) {
    const race = this.race;
    const lap = Math.min(player.lap + 1, race.laps);
    this.elements.lapValue.textContent = `${lap}/${race.laps}`;
    this.elements.positionValue.textContent = `${player.position}/${race.cars.length}`;
    this.elements.speedValue.textContent = String(Math.round(player.speedKph));
    this.elements.lapTimeValue.textContent = race.formatTime(race.clock - player.lapStartTime);
    this.elements.bestLapValue.textContent = race.formatTime(player.bestLap);
    this.elements.lastLapValue.textContent = race.formatTime(player.lastLap);
    if (this.elements.standings) {
      this.elements.standings.innerHTML = this.buildStandings();
    }

    if (this.bannerTimer > 0) {
      this.bannerTimer -= dt;
      if (this.bannerTimer <= 0) this.elements.banner.classList.remove('visible');
    }
    this.drawMinimap(player);
  }

  // The countdown, then the race-over board.
  updateOverlays(player) {
    const race = this.race;
    if (race.state === 'countdown') {
      const remaining = Math.ceil(race.countdown);
      const fraction = race.countdown - Math.floor(race.countdown);
      this.elements.countdown.classList.add('visible');
      this.elements.countdown.textContent = remaining > 0 ? String(remaining) : 'GO';
      this.elements.countdown.style.opacity = String(0.55 + fraction * 0.45);
    } else {
      this.elements.countdown.classList.remove('visible');
    }

    if (race.state === 'finished') {
      this.elements.results.classList.add('visible');
      this.elements.resultsBody.innerHTML = this.buildResults(player);
    } else {
      this.elements.results.classList.remove('visible');
    }
  }

  // The standings table, with every driver's best lap.
  buildResults(player) {
    const race = this.race;
    const rows = race.ranked.map((car, index) => {
      const isPlayer = car.isPlayer;
      const best = race.formatTime(car.bestLap);
      const total = car.finished ? race.formatTime(car.finishTime) : 'racing';
      return `<tr class="${isPlayer ? 'player' : ''}">
        <td class="pos">${index + 1}</td>
        <td class="who">${car.name}</td>
        <td class="num">${car.number}</td>
        <td class="num">${total}</td>
        <td class="num">${best}</td>
      </tr>`;
    });
    const playerBest = race.formatTime(player.bestLap);
    return `<h2>Race result</h2>
      <table class="standings">
        <thead><tr><th></th><th>Driver</th><th>#</th><th>Total</th><th>Best lap</th></tr></thead>
        <tbody>${rows.join('')}</tbody>
      </table>
      <p class="foot">Your best lap <strong>${playerBest}</strong> &middot; press <b>R</b> to race again</p>`;
  }
}

export { PALETTE };
