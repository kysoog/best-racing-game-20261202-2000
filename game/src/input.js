// Keyboard and mouse. The keyboard drives, the mouse looks around and can
// also steer, so the game is playable with either.

export class Input {
  constructor(canvas, camera) {
    this.canvas = canvas;
    this.camera = camera;
    this.keys = new Set();
    this.pointer = { x: 0, y: 0, down: false, active: false };
    this.steerFromMouse = 0;
    this.wheel = 0;
    this.restartRequested = false;
    this.pauseRequested = false;

    window.addEventListener('keydown', (event) => {
      this.keys.add(event.code);
      if (event.code === 'KeyR') this.restartRequested = true;
      if (event.code === 'Escape') this.pauseRequested = true;
      if (event.code === 'Space') event.preventDefault();
    });
    window.addEventListener('keyup', (event) => {
      this.keys.delete(event.code);
    });
    window.addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('pointermove', (event) => {
      const box = canvas.getBoundingClientRect();
      this.pointer.x = (event.clientX - box.left) / box.width;
      this.pointer.y = (event.clientY - box.top) / box.height;
      this.pointer.active = true;
    });
    canvas.addEventListener('pointerdown', (event) => {
      this.pointer.down = true;
      canvas.setPointerCapture(event.pointerId);
    });
    canvas.addEventListener('pointerup', (event) => {
      this.pointer.down = false;
      if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    });
    canvas.addEventListener('wheel', (event) => {
      event.preventDefault();
      this.wheel += event.deltaY;
    }, { passive: false });
  }

  // The controls the car gets this frame.
  controls() {
    const keys = this.keys;
    let throttle = 0;
    let brake = 0;
    if (keys.has('KeyW') || keys.has('ArrowUp')) throttle = 1;
    if (keys.has('KeyS') || keys.has('ArrowDown')) brake = 1;
    let steer = 0;
    if (keys.has('KeyA') || keys.has('ArrowLeft')) steer -= 1;
    if (keys.has('KeyD') || keys.has('ArrowRight')) steer += 1;

    // The mouse can nudge the wheel, useful for fine corrections.
    if (this.pointer.down && this.pointer.active) {
      const offset = (this.pointer.x - 0.5) * 2;
      this.steerFromMouse += (offset - this.steerFromMouse) * 0.25;
      steer += this.steerFromMouse * 0.6;
    } else {
      this.steerFromMouse *= 0.85;
    }

    return {
      throttle: Math.min(throttle, 1),
      brake: Math.min(brake, 1),
      steer: Math.max(-1, Math.min(1, steer)),
      handbrake: keys.has('Space'),
    };
  }

  // The mouse also swings the camera a little, which shows off the circuit.
  cameraOffset(dt) {
    if (!this.pointer.active) {
      return { yaw: 0, pitch: 0, zoom: 0 };
    }
    const targetYaw = (this.pointer.x - 0.5) * 0.9;
    const targetPitch = (0.5 - this.pointer.y) * 0.35;
    const zoom = Math.max(-8, Math.min(8, this.wheel * 0.02));
    this.wheel *= 0.9;
    const current = this.camera.offset || { yaw: 0, pitch: 0, zoom: 0 };
    current.yaw += (targetYaw - current.yaw) * Math.min(dt * 4, 1);
    current.pitch += (targetPitch - current.pitch) * Math.min(dt * 4, 1);
    current.zoom += (zoom - current.zoom) * Math.min(dt * 6, 1);
    this.camera.offset = current;
    return current;
  }

  takeRestart() {
    const requested = this.restartRequested;
    this.restartRequested = false;
    return requested;
  }

  takePause() {
    const requested = this.pauseRequested;
    this.pauseRequested = false;
    return requested;
  }
}
