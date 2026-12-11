'use strict';

class PressureWaveSound {
  constructor() {
    this.enabled = false;
    this.lastUpdate = -Infinity;
    this.signalPitch = 0;
  }

  async prime() {
    if (!this.context) this.createGraph();
    await this.context.resume();
  }

  get pitch() {
    if (!this.enabled || this.context?.state !== 'running') return this.signalPitch;
    return this.motion.oscillator.frequency.value;
  }

  createGraph() {
    const Context = window.AudioContext ?? window.webkitAudioContext;
    if (!Context) throw new Error('Web Audio unavailable');

    const context = new Context();
    this.context = context;
    this.master = context.createGain();
    this.master.gain.value = 0;
    this.master.connect(context.destination);

    this.base = this.makeVoice('sine', 119.6);
    this.baseOvertone = this.makeVoice('sine', 149.2);
    this.motion = this.makeVoice('sine', 120);
    this.motionOvertone = this.makeVoice('sine', 241.9);
    this.gas = this.makeGasTexture();
    this.motionFilter = context.createBiquadFilter();
    this.motionFilter.type = 'lowpass';
    this.motionFilter.frequency.value = 480;
    this.motionFilter.Q.value = .55;
    this.base.gain.connect(this.master);
    this.baseOvertone.gain.connect(this.master);
    this.motion.gain.connect(this.motionFilter).connect(this.master);
    this.motionOvertone.gain.connect(this.motionFilter);
    this.gas.gain.connect(this.master);
  }

  makeVoice(type, pitch) {
    const oscillator = this.context.createOscillator();
    oscillator.type = type;
    oscillator.frequency.value = pitch;
    const gain = this.context.createGain();
    gain.gain.value = 0;
    oscillator.connect(gain);
    oscillator.start();
    return { oscillator, gain };
  }

  makeGasTexture() {
    const { context } = this;
    const buffer = context.createBuffer(1, context.sampleRate * 4, context.sampleRate);
    const samples = buffer.getChannelData(0);
    let seed = 16459;
    for (let i = 0; i < samples.length; i++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      samples[i] = (seed / 2147483648 - 1) * Math.min(1, i / 256, (samples.length - 1 - i) / 256);
    }
    const noise = context.createBufferSource();
    noise.buffer = buffer;
    noise.loop = true;
    const resonance = context.createBiquadFilter();
    resonance.type = 'bandpass';
    resonance.frequency.value = 112;
    resonance.Q.value = 2.2;
    const gain = context.createGain();
    gain.gain.value = 0;
    noise.connect(resonance).connect(gain);
    noise.start();
    return { resonance, gain };
  }

  silence() {
    this.signalPitch = 0;
    if (!this.context) return;
    const now = this.context.currentTime;
    this.master.gain.setTargetAtTime(0, now, .045);
    this.motion.gain.gain.setTargetAtTime(0, now, .085);
    this.motionOvertone.gain.gain.setTargetAtTime(0, now, .10);
    this.gas.gain.gain.setTargetAtTime(0, now, .10);
    this.lastUpdate = -Infinity;
  }

  update({ phase, spacing, displacement }) {
    const pitch = 82 * (170 / Math.max(29, Math.min(170, spacing))) ** .58;
    this.signalPitch = pitch;
    if (!this.enabled || this.context?.state !== 'running') return;
    const now = this.context.currentTime;
    if (now - this.lastUpdate < .028) return;
    this.lastUpdate = now;
    const amplitude = Math.min(1, displacement / 100);
    const pulse = Math.cos(phase * 2 * Math.PI);
    this.master.gain.setTargetAtTime(1, now, .06);
    this.base.gain.gain.setTargetAtTime(.052 + .012 * pulse, now, .15);
    this.baseOvertone.gain.gain.setTargetAtTime(.022 + .006 * pulse, now, .18);
    this.motion.oscillator.frequency.setTargetAtTime(pitch, now, .11);
    this.motionOvertone.oscillator.frequency.setTargetAtTime(2.016 * pitch, now, .12);
    this.motionFilter.frequency.setTargetAtTime(235 + 260 * amplitude, now, .12);
    this.motion.gain.gain.setTargetAtTime(.27 * amplitude ** .84, now, .085);
    this.motionOvertone.gain.gain.setTargetAtTime(.078 * amplitude, now, .11);
    this.gas.resonance.frequency.setTargetAtTime(112 + Math.min(125, pitch) * amplitude, now, .13);
    this.gas.gain.gain.setTargetAtTime(.085 + .31 * amplitude, now, .12);
  }
}
