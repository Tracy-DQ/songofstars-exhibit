'use strict';

const lightEase = value => {
  const t = clamp(value);
  return t * t * (3 - 2 * t);
};

const scanFrequency = frequency => clamp(Math.log2(frequency / 100) / 4.3);
const pulseRate = frequency => .72 + 2.10 * scanFrequency(frequency);
const scanPulse = phase => .39 + .61 * (.5 + .5 * Math.cos(phase * 2 * Math.PI));
const coreSamples = 8;

function noteLight(midi, large, projectedSize, rms) {
  const frequency = 440 * 2 ** ((midi - 69) / 12);
  const octaves = clamp(Math.log2(frequency / 130.81) / 3);
  return {
    width: 13 + 41 * octaves,
    span: (large ? 82 : 49) * Math.sqrt(projectedSize),
    intensity: .68 * Math.sqrt(clamp(rms / .021)),
    pulseRate: pulseRate(frequency),
  };
}

const silhouetteMasks = Object.fromEntries(Object.entries(bodyAlpha).map(([id,[width,height,encoded]]) =>
  [id,{width,height,alpha:Uint8Array.from(atob(encoded), c => c.charCodeAt(0))}]));

function bodyCoverage(id, bounds, x, y) {
  const u = .5 + (x - bounds.x) / (2 * bounds.halfWidth);
  const v = .5 + (y - bounds.y) / (2 * bounds.halfHeight);
  if (u < 0 || u > 1 || v < 0 || v > 1) return 0;
  const {width,height,alpha} = silhouetteMasks[id];
  const col = u * (width - 1);
  const row = v * (height - 1);
  const x0 = Math.min(width - 2, Math.floor(col));
  const y0 = Math.min(height - 2, Math.floor(row));
  const a = col - x0;
  const b = row - y0;
  const i = y0 * width + x0;
  const top = alpha[i] + a * (alpha[i+1] - alpha[i]);
  const bottom = alpha[i+width] + a * (alpha[i+width+1] - alpha[i+width]);
  return lightEase((top + b * (bottom - top)) / 255);
}

function easeToward(previous, target, dt, seconds) {
  return previous + (target - previous) * (1 - Math.exp(-dt / seconds));
}

class ScanLight {
  radius = 67;
  rows;
  step;
  lastFrame;
  spectra = new Map();
  dust = [0,0];
  dustPhase = 0;

  constructor(height,startFade=0) {
    this.strip = document.createElement('canvas');
    this.strip.width = this.radius * 2 + 1;
    this.rows = Math.ceil(height / 3);
    this.strip.height = this.rows;
    this.step = height / this.rows;
    this.rowOpacity = Float32Array.from({length:this.rows},(_,row) =>
      startFade > 0 ? lightEase(row*this.step/startFade) : 1);
    this.surface = this.strip.getContext('2d');
    this.image = this.surface.createImageData(this.strip.width,this.rows);
    this.field = new Float32Array(this.strip.width * this.rows);
    this.dustProfile = new Float32Array(this.rows);
    this.core = new Float32Array(this.rows);
    this.coreStrip = document.createElement('canvas');
    this.coreStrip.width = 81;
    this.coreStrip.height = this.rows;
    this.coreSurface = this.coreStrip.getContext('2d');
    this.coreImage = this.coreSurface.createImageData(this.coreStrip.width,this.rows);
    for (let i = 0; i < this.image.data.length; i += 4) this.image.data.set([172,210,255],i);
  }

  add(row, width, strength) {
    if (strength < .001) return;
    const last = Math.min(this.radius,Math.ceil(width));
    const center = row * this.strip.width + this.radius;
    this.field[center] += strength;
    for (let dx = 1; dx < last; dx++) {
      const falloff = (1 - (dx / width) ** 2) ** 3;
      const alpha = strength * falloff;
      this.field[center - dx] += alpha;
      this.field[center + dx] += alpha;
    }
  }

  drawCore(ctx,x,height,cssScale) {
    const {width} = this.coreStrip;
    const middle = (width - 1) / 2;
    const pixels = this.coreImage.data;
    for (const [row,energy] of this.core.entries()) {
      const boost = 1 - Math.exp(-energy * 1.65);
      const reach = 1.25 + 4.8 * boost; // Half the lit width, in CSS pixels.
      const opacity = .56 + .44 * lightEase(energy / .22);
      const center = (.77 + .23 * boost) * opacity * this.rowOpacity[row];
      for (let col = 0; col < width; col++) {
        const distance = Math.abs(col - middle) / coreSamples / reach;
        const glow = 1 - lightEase(distance);
        const i = (row * width + col) * 4;
        pixels[i] = 165 + 87 * glow;
        pixels[i + 1] = 205 + 49 * glow;
        pixels[i + 2] = 255;
        pixels[i + 3] = Math.round(center * glow * 255);
      }
    }
    this.coreSurface.putImageData(this.coreImage,0,0);
    const projectedWidth = width * cssScale / coreSamples;
    ctx.drawImage(this.coreStrip,x - projectedWidth / 2,0,projectedWidth,height);
  }

  draw(ctx, {x,height,now,cssScale = 1,stars,bodies,dustAt,dustLevels,dustTone,sampleBody = bodyCoverage}) {
    const dt = this.lastFrame === undefined ? .034 : Math.max(0,(now - this.lastFrame) / 1000);
    this.lastFrame = now;
    this.field.fill(0);
    this.core.fill(0);
    this.dust = this.dust.map((level,i) => easeToward(level,dustLevels[i],dt,.24));
    const bodyLights = bodies.map(body => {
      const previous = this.spectra.get(body.id) ?? {rms:0,frequency:body.frequency || 260,phase:0};
      const rms = easeToward(previous.rms,body.rms,dt,.085);
      const frequency = easeToward(previous.frequency,body.frequency || previous.frequency,dt,.22);
      const phase = (previous.phase + dt * pulseRate(frequency)) % 1;
      this.spectra.set(body.id,{rms,frequency,phase});
      const pulse = scanPulse(phase);
      const strength = .88 * Math.sqrt(clamp(rms / .023)) * pulse;
      return {...body,rms,strength,width:(16 + 50 * scanFrequency(frequency)) * (.81 + .25 * pulse)};
    });

    let dustChanging = false;
    const activity = dustTone?.strength ?? 0;
    const balance = dustTone?.balance ?? .5;
    this.dustPhase = (this.dustPhase + dt * (.56 + .75 * balance)) % 1;
    const dustAngle = this.dustPhase * Math.PI * 2;
    for (let row = 0; row < this.rows; row++) {
      const y = (row + .5) * this.step;
      let local = 0;
      if (this.dust[0] + this.dust[1] > .003) {
        const [cool,warm] = dustAt(y);
        local = .047 * cool * this.dust[0] + .056 * warm * this.dust[1];
        if (dustTone) local = 1.12 * (1 - Math.exp(-local / 1.3));
      }
      const dust = easeToward(this.dustProfile[row],local,dt,.30);
      this.dustProfile[row] = dust;
      if (dustTone) {
        const pulse = Math.sin(dustAngle - y * .012);
        const width = (16 + 4 * balance + 3 * activity * pulse) * (.44 + .56 * this.rowOpacity[row]);
        this.add(row,width,dust * (1 + .21 * activity * pulse));
        this.core[row] += dust * activity * (.04 + .028 * pulse);
      } else {
        this.add(row,19,dust);
      }
      dustChanging ||= Math.abs(dust - local) > .001;
      for (const body of bodyLights) {
        const coverage = sampleBody(body.id,body.bounds,x,y);
        this.core[row] += coverage * (.32 + body.strength);
        this.add(row,12,coverage * .14);
        this.add(row,body.width,coverage * body.strength);
      }
    }

    for (const star of stars) {
      const light = noteLight(star.midi,star.large,star.scale,star.rms);
      const proximity = 1 - lightEase(Math.abs(star.x - x) / (star.large ? 85 : 62));
      const above = Math.max(0, Math.floor((star.y - light.span) / this.step));
      const below = Math.min(this.rows - 1, Math.ceil((star.y + light.span) / this.step));
      for (let row = above; row <= below; row++) {
        const t = Math.abs((row + .5) * this.step - star.y) / light.span;
        if (t >= 1) continue;
        const pulse = scanPulse((star.age ?? 0) * light.pulseRate);
        const energy = proximity * light.intensity * (1 - t * t) ** 3 * pulse;
        this.core[row] += energy;
        this.add(row,light.width * (.81 + .25 * pulse),energy);
      }
    }

    for (let row = 0; row < this.rows; row++) {
      const first = row * this.strip.width;
      const ceiling = .49 * this.rowOpacity[row];
      for (let i = first; i < first + this.strip.width; i++) {
        // Soft ceiling prevents several simultaneous halos from washing out the sky.
        const alpha = ceiling * (1 - Math.exp(-this.field[i] / .49));
        this.image.data[i * 4 + 3] = Math.round(alpha * 255);
      }
    }
    this.surface.putImageData(this.image,0,0);
    ctx.drawImage(this.strip,x - this.radius - .5,0,this.strip.width,height);
    this.drawCore(ctx,x,height,cssScale);
    return dustChanging || this.dust.some((level,i) => Math.abs(level - dustLevels[i]) > .004) ||
      bodyLights.some(body => body.rms > .00025);
  }
}
