'use strict';

const camera = {x: .5, y: .5, zoom: 1};
const perseus = {x: .739, y: .287, depth: .96};
const fieldZoomLimit = 12;
const perseusZoomLimit = 36;
const unit = (value, min, max) => Math.max(min, Math.min(max, value));
const layerScale = depth => camera.zoom ** (1 - depth * .51);
const isHome = () => camera.zoom === 1 && camera.x === .5 && camera.y === .5;
const project = (x, y, depth) => {
  const scale = layerScale(depth);
  return [.5 + (x - camera.x) * scale, .5 + (y - camera.y) * scale];
};
const unproject = (x, y, depth) => {
  const scale = layerScale(depth);
  return [camera.x + (x - .5) / scale, camera.y + (y - .5) / scale];
};
function focusedOnPerseus() {
  const [x, y] = project(perseus.x, perseus.y, perseus.depth);
  return camera.zoom > 1 && Math.hypot(x - .5, y - .5) < .76;
}

function perseusForegroundFade() {
  const ease = t => t * t * (3 - 2 * t);
  const zoom = unit((camera.zoom - 4.5) / (8 - 4.5), 0, 1);
  if (zoom === 0) return 0;
  const [x, y] = project(perseus.x, perseus.y, perseus.depth);
  const distance = Math.hypot((x - .5) / .19, (y - .5) / .19);
  const centered = 1 - ease(unit((distance - .25) / .75, 0, 1));
  return .86 * ease(zoom) * centered;
}

function velaClearance(bounds, contour, width, height, starRadius) {
  const endZoom = 2.67;
  const startZoom = 1.65;
  const unrestricted = {penalty: () => 0, reduction: 0, spacing: 0};
  if (camera.zoom <= startZoom) return unrestricted;
  const {columns,rows} = contour;
  const left = bounds.x - bounds.halfWidth;
  const top = bounds.y - bounds.halfHeight;
  const cellWidth = 2 * bounds.halfWidth / columns.length;
  const cellHeight = 2 * bounds.halfHeight / rows;
  // Use contiguous emission so isolated optical points do not create holes.
  const spans = columns.map(column => column.filter(([a,b]) => b - a >= 4));
  let total = 0;
  let visible = 0;
  spans.forEach((column,i) => {
    const x = left + i * cellWidth;
    const visibleWidth = unit((Math.min(width,x + cellWidth) - Math.max(0,x)) / cellWidth,0,1);
    for (const [a,b] of column) {
      total += b - a;
      const visibleHeight = Math.max(0,Math.min(rows,b,(height - top)/cellHeight) - Math.max(a,-top/cellHeight));
      visible += visibleWidth * visibleHeight;
    }
  });
  const ease = t => t * t * (3 - 2 * t);
  const centered = Math.hypot((bounds.x / width - .5) / .16,(bounds.y / height - .5) / .16);
  const inFrame = total ? visible / total : 0;
  const focus = Math.max(1 - ease(unit((centered - .8) / .45,0,1)),ease(unit((inFrame - .45) / .10,0,1)));
  if (focus === 0) return unrestricted;
  const progress = focus * unit((camera.zoom - startZoom) / (endZoom - startZoom),0,1) ** 1.55;
  const occupied = visible * cellWidth * cellHeight / (width * height);
  const closeUp = ease(unit((camera.zoom - endZoom) / (6 - endZoom),0,1));
  const reduction = Math.round(progress * (14 + 5 * (occupied - .22)) + focus * closeUp * 7);

  function penalty(star,[x,y]) {
    const variation = random(hash(`vela:${star.id}`))();
    const radius = starRadius(star) * (.86 + variation * .26);
    const px = x * width, py = y * height;
    if (progress === 1 && bodyCoverage('vela',bounds,px,py) > .4) return Infinity;
    const first = Math.max(0,Math.floor((px - radius - left) / cellWidth));
    const last = Math.min(columns.length - 1,Math.floor((px + radius - left) / cellWidth));
    let distance = radius;
    for (let i=first;i<=last;i++) {
      const columnX = left + i * cellWidth;
      const dx = Math.max(0,columnX - px,px - columnX - cellWidth);
      for (const [a,b] of spans[i]) {
        const dy = Math.max(0,top + a * cellHeight - py,py - top - b * cellHeight);
        distance = Math.min(distance,Math.hypot(dx,dy));
      }
    }
    const threshold = .12 + variation * .66 + .20 * distance / radius;
    if (distance < radius && progress >= threshold) return Infinity;
    return 40 * progress * (1 - distance / radius);
  }
  return {penalty,reduction,spacing:progress};
}

function apportionStars(total, counts) {
  const sum = counts.reduce((a,b) => a+b,0);
  const shares = counts.map(count => total * count / sum);
  const allocated = shares.map(Math.floor);
  const extras = total - allocated.reduce((a,b) => a+b,0);
  const order = shares.map((share,index) => ({index,remainder:share-allocated[index]}))
    .sort((a,b) => b.remainder-a.remainder || counts[b.index]-counts[a.index]);
  for (const {index} of order.slice(0,extras)) allocated[index]++;
  return allocated;
}

const observationStarDensity = 1.5;

function expandObservationStars(stars, width, height) {
  const count = Math.round(stars.length * (observationStarDensity - 1));
  const sizes = ["large", "medium"];
  const sizeCounts = apportionStars(count, sizes.map(size => stars.filter(star => star.size === size).length));
  const result = [...stars];
  const inHomeView = ([x, y]) => Math.abs(x - .5) <= .3325 && Math.abs(y - .5) <= .4;
  const candidates = Array.from({length: 16 * 16}, (_, index) => {
    const next = random(hash(`density-point:${index}`));
    return {
      point: [((index % 16) + .27 + .46 * next()) / 16,
        (Math.floor(index / 16) + .27 + .46 * next()) / 16],
      clearance: Infinity,
    };
  });

  function include(point) {
    for (const candidate of candidates) {
      const dx = (candidate.point[0] - point[0]) * width;
      const dy = (candidate.point[1] - point[1]) * height;
      candidate.clearance = Math.min(candidate.clearance, dx * dx + dy * dy);
    }
  }

  for (const {point} of stars) include(point);
  for (const [sizeIndex, size] of sizes.entries()) {
    const counts = timbres.map(timbre => stars.filter(star => star.size === size && star.timbre === timbre).length);
    const additions = apportionStars(sizeCounts[sizeIndex], counts);
    for (const [index, timbre] of timbres.entries()) {
      const currentVisible = stars.filter(star => star.size === size && star.timbre === timbre && inHomeView(star.point)).length;
      const inViewCount = Math.min(additions[index], Math.round(currentVisible * (observationStarDensity - 1)));
      for (let added = 0; added < additions[index]; added++) {
        const inside = added < inViewCount;
        const eligible = candidates.filter(candidate => inHomeView(candidate.point) === inside);
        const {point} = eligible.reduce((best, candidate) =>
          candidate.clearance > best.clearance ? candidate : best);
        const id = `density:${size}/${index}/${added}`;
        const next = random(hash(id));
        const depth = size === "large" ? .12 + .24 * next() : .33 + .51 * next();
        result.push({point, size, id, home: true, depth, timbre});
        include(point);
      }
    }
  }
  return result;
}

function makeViewport(stars, width, height, density = 1) {
  const groups = ['large', 'medium'].flatMap(size => timbres.map(timbre => ({
    size, timbre, target: stars.filter(star => star.size === size && star.timbre === timbre).length,
  })));
  const largeCounts = groups.slice(0,timbres.length).map(group => group.target);
  const mediumCounts = groups.slice(timbres.length).map(group => group.target);
  const timbreCounts = largeCounts.map((large,i) => large + mediumCounts[i]);
  const totalLarge = largeCounts.reduce((a,b) => a+b,0);

  function quotasFor(count, available) {
    const [large] = apportionStars(count,[totalLarge,stars.length-totalLarge]);
    const sounds = apportionStars(count,timbreCounts);
    const largeSounds = apportionStars(large,largeCounts);
    if (available) {
      const min = sounds.map((n,i) => Math.max(0,n - available[i + timbres.length]));
      const max = sounds.map((n,i) => Math.min(n,available[i]));
      if (min.some((n,i) => n > max[i]) || min.reduce((a,b)=>a+b,0) > large ||
          max.reduce((a,b)=>a+b,0) < large) return null;
      largeSounds.forEach((n,i) => { largeSounds[i] = unit(n,min[i],max[i]); });
      let difference = large - largeSounds.reduce((a,b)=>a+b,0);
      for (let i=0;i<largeSounds.length && difference!==0;i++) {
        const change = unit(difference,min[i]-largeSounds[i],max[i]-largeSounds[i]);
        largeSounds[i] += change;
        difference -= change;
      }
    }
    return [...largeSounds,...sounds.map((n,i) => n-largeSounds[i])];
  }

  function keepBalanced(selected, held) {
    const indexOf = star => groups.findIndex(group => group.size === star.size && group.timbre === star.timbre);
    const available = groups.map(() => 0);
    for (const {star} of selected) available[indexOf(star)]++;
    const heldGroup = selected.some(({star})=>star===held) ? indexOf(held) : -1;
    for (let count=selected.length;count>=timbres.length;count--) {
      const quotas = quotasFor(count,available);
      if (!quotas || (heldGroup >= 0 && quotas[heldGroup] === 0)) continue;
      return selected.filter(({star}) => quotas[indexOf(star)]-- > 0);
    }
    return selected;
  }
  const storageKey = 'space-visuals-stage4-star-positions';
  const moved = new Map();
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey) || '[]');
    for (const entry of entries) {
      const [id, data] = entry;
      if (typeof id === 'string' && groups.some(group => group.size === data.size && group.timbre === data.timbre) &&
          data.point.length === 2 && data.point.every(Number.isFinite) &&
          Number.isFinite(data.depth) && data.depth >= 0 && data.depth <= 1) {
        moved.set(id, data);
      }
    }
  } catch { /* A fresh view works even where local storage is unavailable. */ }

  function position(star) {
    return project(...(moved.get(star.id)?.point ?? star.point), star.depth);
  }

  function move(star, point) {
    moved.set(star.id, {point, size: star.size, timbre: star.timbre, depth: star.depth, home: star.home});
  }

  function save() {
    try { localStorage.setItem(storageKey, JSON.stringify([...moved])); }
    catch { /* Positions remain available in this preview session. */ }
  }

  function createCandidate(id, point, depth, size, timbre) {
    const next = random(hash(`shimmer:${id}`));
    return {id, point, depth, size, timbre, slot: Math.floor(next() * 8),
      phase: next() * tau, speed: .65 + next() * .48, amplitude: .34 + next() * .23};
  }

  function catalog(previous) {
    const candidates = new Map(stars.map(star => [star.id, star]));
    // Keep visible stars as candidates when crossing into a finer tile grid.
    for (const {star} of previous) candidates.set(star.id, star);
    for (const [id, entry] of moved) {
      if (!candidates.has(id)) candidates.set(id, createCandidate(id, entry.point, entry.depth, entry.size, entry.timbre));
    }
    const depths = [.19, .52, .87];
    const levels = Math.min(4, Math.floor(Math.log2(camera.zoom)) + 1);
    for (const [layer, depth] of depths.entries()) {
      const [left, top] = unproject(0, 0, depth);
      const [right, bottom] = unproject(1, 1, depth);
      const level = Math.max(0, Math.ceil(Math.log2(layerScale(depth))));
      const step = .29 / 2 ** level;
      for (let row = Math.floor(top / step); row <= Math.floor(bottom / step); row++) {
        for (let col = Math.floor(left / step); col <= Math.floor(right / step); col++) {
          for (const [variant, {size, timbre}] of groups.entries()) {
            const id = `tile:${layer}/${level}/${col}/${row}/${variant}`;
            if (candidates.has(id)) continue;
            const next = random(hash(id));
            candidates.set(id, createCandidate(id, [
              (col + .05 + .90 * next()) * step, (row + .05 + .90 * next()) * step,
            ], depth, size, timbre));
          }
        }
      }
    }
    if (focusedOnPerseus()) {
      for (let index = 0; index < 96; index++) {
        const id = `perseus:${index}`;
        if (candidates.has(id)) continue;
        const next = random(hash(id));
        const angle = next() * tau;
        const spread = .021 + .19 * next() ** 1.2;
        const [size, timbre] = [index % 4 === 0 ? 'large' : 'medium', timbres[index % 3]];
        const depth = .78 + .19 * next();
        if (next() > unit((levels + camera.zoom * .6) / 8, .25, 1)) continue;
        candidates.set(id, createCandidate(id, [
          perseus.x + Math.cos(angle) * spread, perseus.y + Math.sin(angle) * spread * 1.22,
        ], depth, size, timbre));
      }
    }
    return [...candidates.values()];
  }

  function select(previous, held, clearance, starRadius) {
    if (isHome() && ![...moved.keys()].some(id => id.startsWith('tile:') || id.startsWith('perseus:'))) {
      return stars.map(star => ({star, point: position(star)}));
    }

    const oldIds = new Set(previous.map(({star}) => star.id));
    const candidates = catalog(previous).map(star => ({star, point: position(star)}))
      .filter(({point, star}) => {
        const [x,y] = point;
        return star === held || (x >= .012 && x <= .988 && y >= .012 && y <= .988);
      })
      .map(candidate => {
        const {star, point} = candidate;
        return {...candidate, penalty: clearance.penalty(star,point),
          radius: clearance.spacing ? starRadius(star) : 0, spacingPenalty: 0,
          group: groups.find(group => group.size === star.size && group.timbre === star.timbre),
          band: unit(Math.floor(point[0] * 8), 0, 7), instrument: timbres.indexOf(star.timbre)};
      })
      .filter(({penalty}) => Number.isFinite(penalty));
    const selected = [];
    const occupancy = Array(8).fill(0);
    const instruments = timbres.map(() => Array(8).fill(0));
    const reduction = Math.round(clearance.reduction * density);
    const targetCount = stars.length - reduction;
    const quotas = reduction > 0 ? quotasFor(targetCount) : groups.map(group => group.target);
    const remaining = new Map(groups.map((group,i) => [group,quotas[i]]));
    const focus = focusedOnPerseus();
    while ([...remaining.values()].some(Boolean)) {
      let winner;
      let highest = -Infinity;
      for (const candidate of candidates) {
        const {star, group, band, instrument, spacingPenalty} = candidate;
        if (candidate.selected || candidate.crowded || !remaining.get(group)) continue;
        const persistence = star === held ? 1000 : moved.has(star.id) ? 90 : oldIds.has(star.id) ? 10 : 0;
        const foreground = focus && camera.zoom > 2.6 ? 1.5 * star.depth : 0;
        const cluster = star.id.startsWith('perseus:') ? unit((camera.zoom - 1) * 1.4, 0, 8) : 0;
        const score = persistence + (star.home ? 1.4 : 0) + cluster + foreground - candidate.penalty -
          occupancy[band] * 1.85 - instruments[instrument][band] * 2.9 - spacingPenalty +
          hash(star.id) / 4294967296;
        if (score > highest) {
          winner = {candidate, group, band, instrument};
          highest = score;
        }
      }
      if (!winner) break;
      const {candidate, group, band, instrument} = winner;
      candidate.selected = true;
      selected.push(candidate);
      remaining.set(group, remaining.get(group) - 1);
      occupancy[band]++;
      instruments[instrument][band]++;
      // Keep the spacing cost accumulated once per accepted star.
      for (const peer of candidates) {
        if (peer.selected || peer.crowded || !remaining.get(peer.group)) continue;
        const radius = peer.star.size === "large" ? 40 : 28;
        const gap = radius + Math.max(0, (peer.radius + candidate.radius) * .44 - radius) * clearance.spacing;
        const delta = Math.hypot((candidate.point[0] - peer.point[0]) * width,
          (candidate.point[1] - peer.point[1]) * height);
        if (delta < gap * .57 * clearance.spacing) peer.crowded = true;
        else if (delta < gap) peer.spacingPenalty += 11 * (1 - delta / gap);
      }
    }
    return reduction > 0 && selected.length < targetCount ? keepBalanced(selected,held) : selected;
  }

  return {position, move, save, select, moved};
}
