// All the sound is synthesised with the Web Audio API: engine note, tyre
// squeal, wind, the countdown beeps and the lap chime. No audio files, so
// the game ships as pure code.

export class Audio {
  constructor() {
    this.context = null;
    this.enabled = true;
    this.started = false;
    this.muted = false;
  }

  // Browsers only allow sound after a gesture, so everything is set up lazily.
  start() {
    if (this.started || !this.enabled) return;
    const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Context) {
      this.enabled = false;
      return;
    }
    try {
      this.context = new Context();
    } catch {
      this.enabled = false;
      return;
    }
    const context = this.context;
    this.master = context.createGain();
    this.master.gain.value = 0.5;
    this.master.connect(context.destination);

    // Engine: two saws an octave apart, filtered so it growls.
    this.engineGain = context.createGain();
    this.engineGain.gain.value = 0;
    this.engineFilter = context.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.frequency.value = 900;
    this.engineFilter.Q.value = 3;
    this.oscillator = context.createOscillator();
    this.oscillator.type = 'sawtooth';
    this.oscillator.frequency.value = 70;
    this.oscillatorTwo = context.createOscillator();
    this.oscillatorTwo.type = 'square';
    this.oscillatorTwo.frequency.value = 35;
    this.engineGain.connect(this.engineFilter);
    this.engineFilter.connect(this.master);
    this.oscillator.connect(this.engineGain);
    this.oscillatorTwo.connect(this.engineGain);
    this.oscillator.start();
    this.oscillatorTwo.start();

    // Tyre squeal: filtered noise.
    const length = context.sampleRate * 2;
    const buffer = context.createBuffer(1, length, context.sampleRate);
    const data = buffer.getChannelData(0);
    let seed = 12345;
    for (let i = 0; i < length; i += 1) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      data[i] = (seed / 0x3fffffff) - 1;
    }
    this.noiseBuffer = buffer;
    this.squealSource = context.createBufferSource();
    this.squealSource.buffer = buffer;
    this.squealSource.loop = true;
    this.squealFilter = context.createBiquadFilter();
    this.squealFilter.type = 'bandpass';
    this.squealFilter.frequency.value = 2400;
    this.squealFilter.Q.value = 8;
    this.squealGain = context.createGain();
    this.squealGain.gain.value = 0;
    this.squealSource.connect(this.squealFilter);
    this.squealFilter.connect(this.squealGain);
    this.squealGain.connect(this.master);
    this.squealSource.start();

    // Wind, mixed against the engine.
    this.windSource = context.createBufferSource();
    this.windSource.buffer = buffer;
    this.windSource.loop = true;
    this.windFilter = context.createBiquadFilter();
    this.windFilter.type = 'lowpass';
    this.windFilter.frequency.value = 500;
    this.windGain = context.createGain();
    this.windGain.gain.value = 0;
    this.windSource.connect(this.windFilter);
    this.windFilter.connect(this.windGain);
    this.windGain.connect(this.master);
    this.windSource.start();

    this.started = true;
  }

  // A short tone, used for the countdown and the lap chime.
  beep(frequency, duration, shape = 'square', volume = 0.3) {
    if (!this.started || this.muted) return;
    const context = this.context;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = shape;
    oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(volume, context.currentTime + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + duration);
    oscillator.connect(gain);
    gain.connect(this.master);
    oscillator.start();
    oscillator.stop(context.currentTime + duration + 0.05);
  }

  // Keep the engine and the tyres in step with the car.
  update(car, throttle, speed) {
    if (!this.started) return;
    const now = this.context.currentTime;
    const revs = 42 + speed * 2.6 + throttle * 40;
    this.oscillator.frequency.setTargetAtTime(revs, now, 0.06);
    this.oscillatorTwo.frequency.setTargetAtTime(revs * 0.5, now, 0.06);
    this.engineFilter.frequency.setTargetAtTime(500 + speed * 26, now, 0.1);
    const load = 0.06 + throttle * 0.16 + Math.min(speed / 90, 1) * 0.1;
    this.engineGain.gain.setTargetAtTime(this.muted ? 0 : load, now, 0.08);
    const squeal = car.drifting ? Math.min(0.22, car.slip * 0.3) : 0;
    this.squealGain.gain.setTargetAtTime(this.muted ? 0 : squeal, now, 0.05);
    this.squealFilter.frequency.setTargetAtTime(1700 + car.slip * 900, now, 0.1);
    this.windGain.gain.setTargetAtTime(this.muted ? 0 : Math.min(0.12, speed / 380), now, 0.1);
  }

  countdownBeep(final) {
    this.beep(final ? 880 : 520, final ? 0.5 : 0.16, 'square', 0.26);
  }

  lapChime() {
    this.beep(760, 0.22, 'triangle', 0.22);
    window.setTimeout(() => this.beep(1140, 0.36, 'triangle', 0.2), 110);
  }

  finishFanfare() {
    const notes = [523, 659, 784, 1046];
    notes.forEach((note, index) => {
      window.setTimeout(() => this.beep(note, 0.3, 'triangle', 0.22), index * 130);
    });
  }

  crash() {
    if (!this.started || this.muted) return;
    const context = this.context;
    const source = context.createBufferSource();
    source.buffer = this.noiseBuffer;
    const filter = context.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 1200;
    const gain = context.createGain();
    const now = context.currentTime;
    gain.gain.setValueAtTime(0.3, now);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.28);
    source.connect(filter);
    filter.connect(gain);
    gain.connect(this.master);
    source.start(now);
    source.stop(now + 0.3);
  }

  toggleMute() {
    this.muted = !this.muted;
    if (this.master) this.master.gain.value = this.muted ? 0 : 0.5;
    return this.muted;
  }
}
