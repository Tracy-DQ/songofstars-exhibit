'use strict';

function createPressureWave(pointerSurface, waveSound) {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let projection;

  const width = 2400;
  const height = 1792;
  const source = { x: .363 * width, y: .667 * height };
  const waveRadii = [32, 64, 96, 134, 181, 238, 307, 393, 500, 627, 781, 962, 1160];
  const releaseInterval = .96;
  const lifetime = (waveRadii.length - 1) * releaseInterval;
  const gridStep = 15;
  const angleCount = 480;
  const fullCircle = 2 * Math.PI;
  const markLifetime = 1.95;
  const responseDelay = .024;
  const responsePeak = .175;
  const interactionGain = 1.5;

  let time = 0;
  let lastFrame;
  let previous;
  let heading;
  let activeTouch;
  let paused = true;
  let interactive = false;
  const disturbances = [];

  function smooth(from, to, value) {
    const clamped = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return clamped * clamped * (3 - 2 * clamped);
  }

  function easeWater(from, to, value) {
    const clamped = Math.max(0, Math.min(1, (value - from) / (to - from)));
    return clamped ** 3 * (10 + clamped * (-15 + 6 * clamped));
  }

  function angleDistance(a, b) {
    return Math.atan2(Math.sin(a - b), Math.cos(a - b));
  }

  function direction(angle) {
    const lobe = Math.max(0, Math.cos(angle + .65));
    return {
      angle, lobe,
      axis: 1 + .43 * lobe ** 3 + .064 * Math.sin(2 * angle + .9)
        + .043 * Math.cos(3 * angle - 1) + .024 * Math.sin(5 * angle + .3),
      band: Math.sin(3 * angle), bandShift: Math.cos(3 * angle),
      drift: Math.cos(5 * angle), driftShift: Math.sin(5 * angle),
    };
  }

  function polar(x, y) {
    const dx = x - source.x;
    const dy = (y - source.y) / .89;
    return { radius: Math.hypot(dx, dy), angle: Math.atan2(dy, dx) };
  }

  const angles = Array.from({ length: angleCount }, (_, index) =>
    direction(index * fullCircle / angleCount - Math.PI));

  const grid = [];
  for (let y = 7; y < height; y += gridStep) {
    for (let x = 7; x < width; x += gridStep) {
      const gas = smooth(6, 84, gasLuminance[grid.length]);
      const { radius, angle } = polar(x, y);
      const bin = Math.round((angle + Math.PI) * angleCount / fullCircle) % angleCount;
      grid.push({ x, y, radius, bin, gas, fade: .023 + .977 * gas, size: .55 + .45 * Math.sqrt(gas) });
    }
  }

  const sprites = Array.from({ length: 65 }, (_, index) => {
    const sprite = document.createElement('canvas');
    const center = sprite.width = sprite.height = 32;
    const surface = sprite.getContext('2d');
    const middle = center / 2;
    const alpha = index / 32;
    const glow = surface.createRadialGradient(middle, middle, 0, middle, middle, middle);
    glow.addColorStop(0, `rgba(230,250,255,${Math.min(1, alpha)})`);
    glow.addColorStop(.28, `rgba(180,225,249,${Math.min(1, alpha * .78)})`);
    glow.addColorStop(.58, `rgba(113,190,228,${Math.min(1, alpha * .39)})`);
    glow.addColorStop(1, 'rgba(113,190,228,0)');
    surface.fillStyle = glow;
    surface.fillRect(0, 0, center, center);
    return sprite;
  });

  function radiusAtAge(age) {
    const phase = Math.max(0, Math.min(waveRadii.length - 1, age / releaseInterval));
    const index = Math.min(waveRadii.length - 2, Math.floor(phase));
    const t = phase - index;
    const left = waveRadii[index];
    const right = waveRadii[index + 1];
    const gap = right - left;
    const startSpeed = (right - (waveRadii[index - 1] ?? left - gap)) / 2;
    const endSpeed = ((waveRadii[index + 2] ?? right + gap) - left) / 2;
    return left + gap * t * t * (3 - 2 * t)
      + startSpeed * t * (1 - t) ** 2 - endSpeed * t * t * (1 - t);
  }

  function displacement(front, angle, radius, limit) {
    let shift = 0;
    for (const mark of front) {
      const drift = mark.tangent * .58 * (1 - Math.exp(-mark.age / .58));
      const offset = angleDistance(angle, mark.angle) * radius - drift;
      const spread = 76 + 28 * smooth(responsePeak, markLifetime, mark.age);
      const falloff = Math.exp(-.5 * (offset / spread) ** 2);
      const envelope = easeWater(responseDelay, responsePeak, mark.age)
        * (1 - easeWater(responsePeak, markLifetime, mark.age));
      shift += mark.amount * falloff * envelope;
    }
    return interactionGain * limit * Math.tanh(shift / limit);
  }

  function waveCenter(radius, bearing) {
    const { angle, axis } = bearing;
    const ripple = .027 * Math.sin(3 * angle - radius / 170) + .018 * Math.cos(2 * angle + radius / 210);
    return radius * (axis + ripple);
  }

  function activeFronts() {
    const result = [];
    const groups = new Map();
    for (const mark of disturbances) {
      if (!groups.has(mark.id)) groups.set(mark.id, []);
      groups.get(mark.id).push({ ...mark, age: time - mark.time });
    }
    const first = Math.ceil((time - lifetime) / releaseInterval);
    const last = Math.floor(time / releaseInterval);
    for (let id = first; id <= last; id++) {
      const age = time - id * releaseInterval;
      const radius = radiusAtAge(age);
      const phase = age / releaseInterval - 1;
      const progress = Math.max(0, Math.min(1, phase / 10));
      const fade = smooth(0, releaseInterval * .82, age)
        * (1 - smooth(lifetime - releaseInterval, lifetime, age));
      const marks = groups.get(id) ?? [];
      const limit = Math.max(15, Math.min(74, (radius - radiusAtAge(age - releaseInterval)) * .46));
      result.push({ id, age, radius, phase, progress, fade, marks, limit });
    }
    return result;
  }

  function prepareFront(front) {
    const phase = Math.max(0, front.phase);
    const bandShift = .3 * phase;
    const driftShift = .5 * phase;
    const range = 10.4 - 2.2 * front.progress;
    const center = new Float32Array(angleCount);
    const band = new Float32Array(angleCount);
    const brightness = new Float32Array(angleCount);
    for (let i = 0; i < angleCount; i++) {
      const bearing = angles[i];
      center[i] = waveCenter(front.radius, bearing)
        + displacement(front.marks, bearing.angle, front.radius, front.limit);
      band[i] = range * (1 + .22 * (bearing.band * Math.cos(bandShift) + bearing.bandShift * Math.sin(bandShift)));
      brightness[i] = .84 + .16 * (bearing.drift * Math.cos(driftShift) - bearing.driftShift * Math.sin(driftShift));
    }
    return { front, center, band, brightness, fade: front.fade, edge: smooth(8.7, 9.3, phase),
      radiusFalloff: 1 - .69 * front.progress ** .86 };
  }

  function paint(reveal) {
    ctx.save();
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.restore();
    const fronts = [];
    for (const front of activeFronts()) {
      // Inner fronts enter first. Small alternating offsets vary the spacing in time.
      const distance = front.age/lifetime;
      const start = .84*distance + .028*Math.sin(distance*20);
      front.fade *= smooth(start,Math.min(1,start+.16),reveal);
      if (front.fade > .006) fronts.push(prepareFront(front));
    }
    for (const point of grid) {
      if (point.fade < .028) continue;
      let best;
      let closest = 2.1;
      for (const front of fronts) {
        const gap = Math.abs(point.radius - front.center[point.bin]) / front.band[point.bin];
        if (gap < closest) {
          closest = gap;
          best = front;
        }
      }
      if (!best) continue;
      const strength = Math.exp(-.5 * closest * closest);
      const outerReadability = 1 + best.edge * .68 * point.gas * smooth(.6, .95, angles[point.bin].lobe);
      const alpha = .88 * strength * best.brightness[point.bin] * best.radiusFalloff
        * point.fade * outerReadability * best.fade;
      if (alpha < .008) continue;
      const size = (.95 + 5.4 * Math.sqrt(strength * best.radiusFalloff)) * point.size;
      const intensity = alpha * 1.4 * 1.6;
      const spriteLevel = Math.min(64, Math.max(1, Math.round(intensity * 32)));
      ctx.globalAlpha = Math.min(1, intensity * 32 / spriteLevel);
      ctx.drawImage(sprites[spriteLevel], point.x - size, point.y - size, size * 2, size * 2);
    }
    ctx.globalAlpha = 1;
    return fronts;
  }

  function updateSound(fronts) {
    if (!interactive || document.hidden) return;
    let displacementTotal = 0;
    let spacingTotal = 0;
    let weight = 0;
    for (const [index, { front, center }] of fronts.entries()) {
      if (!front.marks.length || front.fade < .1) continue;
      let strongest = 0;
      let localSpacing = 170;
      for (const mark of front.marks) {
        const bin = Math.round((mark.angle + Math.PI) * angleCount / fullCircle) % angleCount;
        const shift = Math.abs(center[bin] - waveCenter(front.radius, angles[bin]));
        if (shift <= strongest) continue;
        strongest = shift;
        const inner = fronts[index + 1];
        const outer = fronts[index - 1];
        const left = inner ? Math.abs(center[bin] - inner.center[bin]) : 0;
        const right = outer ? Math.abs(outer.center[bin] - center[bin]) : 0;
        localSpacing = inner && outer ? (left + right) / 2 : left || right || 170;
      }
      const contribution = strongest * front.fade;
      displacementTotal = Math.hypot(displacementTotal, contribution);
      spacingTotal += localSpacing * contribution;
      weight += contribution;
    }
    waveSound.update({
      phase: time / releaseInterval,
      spacing: weight ? spacingTotal / weight : 170,
      displacement: displacementTotal,
    });
  }

  function configure(pixelWidth,pixelHeight,viewportWidth,viewportHeight,originX,originY) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
    const scale = Math.max(viewportWidth / width,viewportHeight / height);
    projection = {scale,viewportWidth,viewportHeight,x:originX-source.x*scale,y:originY-source.y*scale};
    const scaleX = pixelWidth/viewportWidth;
    const scaleY = pixelHeight/viewportHeight;
    ctx.setTransform(scaleX*scale,0,0,scaleY*scale,projection.x*scaleX,projection.y*scaleY);
    clearPointerTrail();
  }

  function paintFrame(now, reveal = 1) {
    if (paused) return;
    if (lastFrame !== undefined) time += Math.min(.05,Math.max(0,(now-lastFrame)/1000));
    lastFrame = now;
    while (disturbances.length && time - disturbances[0].time > markLifetime) disturbances.shift();
    updateSound(paint(reveal));
  }

  function start() {
    paused = false;
    lastFrame = undefined;
    time = 0;
    disturbances.length = 0;
    clearPointerTrail();
  }

  function stop() {
    paused = true;
    interactive = false;
    activeTouch = undefined;
    clearPointerTrail();
    ctx.save();
    ctx.setTransform(1,0,0,1,0,0);
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.restore();
  }

  function clearPointerTrail() {
    previous = undefined;
    heading = undefined;
  }

  function disturb(fronts, x, y, dx, dy, velocity) {
    const { radius, angle } = polar(x, y);
    if (radius < 42) return;
    const bearing = direction(angle);
    const radialMotion = dx * Math.cos(angle) + dy * Math.sin(angle);
    const tangentialMotion = dy * Math.cos(angle) - dx * Math.sin(angle);
    for (const front of fronts) {
      const gap = waveCenter(front.radius, bearing) - radius;
      if (Math.abs(gap) > 66 || front.fade < .15) continue;
      const headingWeight = smooth(.12, .48, Math.abs(radialMotion));
      const pushAway = Math.tanh((gap + 9 * tangentialMotion) / 17);
      const headingSign = Math.tanh(radialMotion * 6);
      const normal = headingSign * headingWeight + pushAway * (1 - headingWeight);
      const strength = (3.4 + 13.8 * smooth(100, 1450, velocity))
        * (1 - smooth(8, 66, Math.abs(gap)));
      disturbances.push({ id: front.id, angle, time, amount: normal * strength, tangent: tangentialMotion * 43 });
    }
    if (disturbances.length > 200) disturbances.splice(0, disturbances.length - 200);
  }

  function move(event) {
    if (!interactive || (event.pointerType === 'touch' && event.pointerId !== activeTouch)) return;
    const rect = pointerSurface.getBoundingClientRect();
    const x = ((event.clientX-rect.left)*projection.viewportWidth/rect.width-projection.x)/projection.scale;
    const y = ((event.clientY-rect.top)*projection.viewportHeight/rect.height-projection.y)/projection.scale;
    const current = { x, y, stamp: event.timeStamp };
    if (!previous || current.stamp - previous.stamp > 175) {
      heading = undefined;
      previous = current;
      return;
    }
    const dx = x - previous.x;
    const dy = y - previous.y;
    const length = Math.hypot(dx, dy);
    if (length < 12) return;
    const delta = Math.max(12, current.stamp - previous.stamp);
    const velocity = 1000 * length / delta;
    const direction = { x: dx / length, y: dy / length, velocity };
    const start = heading ?? direction;
    const follow = 1 - Math.exp(-delta / 38);
    heading = {
      x: start.x + (direction.x - start.x) * follow,
      y: start.y + (direction.y - start.y) * follow,
      velocity: start.velocity + (velocity - start.velocity) * follow,
    };
    const steps = Math.min(18, Math.ceil(length / 16));
    const fronts = activeFronts();
    for (let i = 1; i <= steps; i++) {
      const fraction = i / steps;
      const tangentX = start.x + (heading.x - start.x) * fraction;
      const tangentY = start.y + (heading.y - start.y) * fraction;
      const speed = start.velocity + (heading.velocity - start.velocity) * fraction;
      disturb(fronts, previous.x + fraction * dx, previous.y + fraction * dy, tangentX, tangentY, speed);
    }
    previous = current;
  }

  pointerSurface.addEventListener('pointermove', move);
  pointerSurface.addEventListener('pointerdown', event => {
    if (interactive && event.pointerType === 'touch' && activeTouch === undefined) {
      activeTouch = event.pointerId;
      canvas.setPointerCapture(activeTouch);
      clearPointerTrail();
      move(event);
    }
  });
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    pointerSurface.addEventListener(name, event => {
      if (event.pointerId === activeTouch) {
        activeTouch = undefined;
        clearPointerTrail();
      }
    });
  }
  pointerSurface.addEventListener('pointerleave', clearPointerTrail);
  return {
    canvas,configure,paintFrame,start,stop,
    setInteractive(value) { interactive = value; },
  };
}
