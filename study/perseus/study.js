"use strict";

const telescope = document.querySelector(".telescope");
const peripheral = telescope.querySelector(".peripheral-sky");
const mapSky = telescope.querySelector(".map-sky");
const view = telescope.querySelector(".view");
const cardSurface = telescope.querySelector(".card-surface");
const status = telescope.querySelector(".load-status");
const sourceFrame = document.querySelector(".scene-source");
const outline = "rgba(213, 220, 231, .85)";
const cell = 5;
const camera = {x: 0, y: 0, zoom: 1, focus: 0};
const reticle = {x: 0, y: 0};
let layout;

function makeSurface(canvas) {
  const box = canvas.getBoundingClientRect();
  const width = Math.max(1, Math.round(box.width));
  const height = Math.max(1, Math.round(box.height));
  const scale = window.devicePixelRatio || 1;
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const context = canvas.getContext("2d");
  context.setTransform(scale, 0, 0, scale, 0, 0);
  return {context, width, height};
}

function cover(sourceWidth, sourceHeight, aspect) {
  const width = Math.min(sourceWidth, sourceHeight * aspect);
  const height = width / aspect;
  return {x: (sourceWidth - width) / 2, y: (sourceHeight - height) / 2, width, height};
}

function roundedPixels(width, height, radiusX, radiusY, step = 2) {
  const path = new Path2D();
  if(radiusX===0 || radiusY===0){
    path.rect(0,0,width,height);
    const rim=new Path2D();
    rim.rect(0,0,width,1);rim.rect(0,height-1,width,1);
    rim.rect(0,0,1,height);rim.rect(width-1,0,1,height);
    return {path,rim};
  }
  const left = [];
  for (let top = 0; top < height; top += step) {
    const rowHeight = Math.min(step, height - top);
    const middle = top + rowHeight / 2;
    const distance = Math.max(0, radiusY - middle, middle - (height - radiusY));
    const inset = step * Math.round(radiusX * (1 - Math.sqrt(1 - (distance / radiusY) ** 2)) / step);
    left.push({top, rowHeight, inset});
    path.rect(inset, top, width - inset * 2, rowHeight);
  }

  // Draw only the inside rim. Its straight sections are exactly one CSS pixel wide.
  const rim = new Path2D();
  left.forEach(({top, rowHeight, inset}, index) => {
    rim.rect(inset, top, 1, rowHeight);
    rim.rect(width - inset - 1, top, 1, rowHeight);
    const above = left[index - 1]?.inset ?? width / 2;
    const below = left[index + 1]?.inset ?? width / 2;
    for (const [adjacent, y] of [[above, top], [below, top + rowHeight - 1]]) {
      if (adjacent <= inset) continue;
      rim.rect(inset, y, adjacent - inset, 1);
      rim.rect(width - adjacent, y, adjacent - inset, 1);
    }
  });
  return {path, rim};
}

const liveSheet = document.createElement("canvas");
const steadyMap = document.createElement("canvas");
let scene;
function setupSkySurfaces(map) {
  const width = telescope.clientWidth;
  const height = telescope.clientHeight;
  const scale = Math.min(window.devicePixelRatio || 1, 1.5);
  liveSheet.width = Math.max(1, Math.round(width * scale));
  liveSheet.height = Math.max(1, Math.round(height * scale));
  steadyMap.width = Math.max(1, Math.round(map.width * scale));
  steadyMap.height = Math.max(1, Math.round(map.height * scale));
  peripheral.width = Math.ceil(width / cell);
  peripheral.height = Math.ceil(height / cell);
  peripheral.style.width = `${peripheral.width * cell}px`;
  peripheral.style.height = `${peripheral.height * cell}px`;
  const frame = view.getBoundingClientRect();
  const stage = telescope.getBoundingClientRect();
  const left = frame.left - stage.left - telescope.clientLeft;
  const top = frame.top - stage.top - telescope.clientTop;
  return {left, top, width, height, scaleX:liveSheet.width / width, scaleY:liveSheet.height / height};
}

function paintLiveSheet(crop) {
  const {main, sheet} = layout;
  const scaleX = crop.width / main.width;
  const scaleY = crop.height / main.height;
  const region = {
    x: crop.x - sheet.left * scaleX,
    y: crop.y - sheet.top * scaleY,
    width: sheet.width * scaleX,
    height: sheet.height * scaleY,
  };
  scene.render(liveSheet, camera, region, false);

  const context = peripheral.getContext("2d", {willReadFrequently:true});
  const columns = peripheral.width;
  const rows = peripheral.height;
  context.imageSmoothingQuality = "high";
  context.drawImage(liveSheet, 0, 0, columns, rows);
  const image = context.getImageData(0, 0, columns, rows);
  const warmBlack = [21, 18, 15];
  for (let i = 0; i < image.data.length; i += 4) {
    for (let channel = 0; channel < 3; channel++) {
      const stepped = Math.round(Math.max(0, image.data[i + channel] - 9) / 25) * 25;
      image.data[i + channel] = warmBlack[channel] * .4 + Math.min(255, stepped) * .6;
    }
  }
  context.putImageData(image, 0, 0);
}

async function connectScene() {
  const timeout = performance.now() + 60000;
  while (performance.now() < timeout) {
    const frame = sourceFrame.contentWindow;
    if (frame?.telescopeScene) return frame.telescopeScene;
    if (sourceFrame.contentDocument?.querySelector("#status")?.textContent === "天体素材加载失败") {
      throw new Error("星空素材载入失败");
    }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw new Error("星空载入超时");
}

function centerOnPerseus() {
  const home = {x: scene.width / 2, y: scene.height / 2, zoom: 1};
  const {bounds:{x,y,halfWidth,halfHeight},contour:{columns,rows}} =
    scene.projectBodies(home).find(body => body.id === "perseus");
  let weight = 0, sumX = 0, sumY = 0;
  columns.forEach((column,index) => {
    for (const [first,last] of column) {
      const area = last - first;
      weight += area;
      sumX += area * (index + .5);
      sumY += area * (first + last) / 2;
    }
  });
  return {
    x: x + (2 * sumX / (weight * columns.length) - 1) * halfWidth,
    y: y + (2 * sumY / (weight * rows) - 1) * halfHeight,
  };
}

function drawCard(sheet) {
  const {context,width,height,visibleHeight,left,top} = layout.card;
  context.clearRect(0,0,width,height);
  if (!visibleHeight) return;
  const corners = roundedPixels(width,visibleHeight,8,Math.min(8,visibleHeight/2));
  context.save();
  context.clip(corners.path);
  context.drawImage(liveSheet, left * sheet.scaleX, top * sheet.scaleY,
    width * sheet.scaleX, visibleHeight * sheet.scaleY, 0, 0, width, visibleHeight);
  context.fillStyle = "rgba(0, 0, 0, .96)";
  context.fillRect(0, 0, width, visibleHeight);
  context.restore();
  context.fillStyle = outline;
  context.fill(corners.rim);
}

function drawMap(crop, main, map) {
  showViewMagnification(camera.zoom);
  const aspect = map.width / map.height;
  const home = cover(scene.width,scene.height,aspect);
  const widthAtRest = Math.max(home.width,crop.width * 1.08,crop.height * aspect * 1.08);
  const heightAtRest = widthAtRest / aspect;
  const overview = {
    x: clamp((scene.width-widthAtRest)/2,crop.x+crop.width-widthAtRest*.98,crop.x-widthAtRest*.02),
    y: clamp((scene.height-heightAtRest)/2,crop.y+crop.height-heightAtRest*.98,crop.y-heightAtRest*.02),
    width: widthAtRest,
    height: heightAtRest,
  };
  scene.render(steadyMap,camera,overview,false);
  const chart = map.context;
  chart.clearRect(0,0,map.width,map.height);
  chart.save();
  chart.clip(map.frame.path);
  paintStarMap(chart, steadyMap, map.width, map.height);
  chart.fillStyle = "rgba(9, 12, 16, .13)";
  chart.fillRect(0,0,map.width,map.height);
  const scale = map.width / overview.width;
  const width = crop.width * scale;
  const height = crop.height * scale;
  chart.translate((crop.x - overview.x) * scale,(crop.y - overview.y) * scale);
  chart.beginPath();
  chart.roundRect(0,0,width,height,[{
    x:main.radiusX * width / main.width,
    y:main.radiusY * height / main.height,
  }]);
  chart.strokeStyle = "rgba(185, 199, 217, .86)";
  chart.stroke();
  chart.fillStyle = "rgba(186, 201, 222, .7)";
  chart.fillRect(Math.round(width / 2) - 4,Math.round(height / 2),9,1);
  chart.fillRect(Math.round(width / 2),Math.round(height / 2) - 4,1,9);
  chart.restore();
  chart.fillStyle = outline;
  chart.fill(map.frame.rim);
}

function setLayout() {
  const main = makeSurface(view);
  const map = makeSurface(mapSky);
  main.radiusX = 0;
  main.radiusY = 0;
  main.frame = roundedPixels(main.width,main.height,main.radiusX,main.radiusY);
  main.target = viewReticleRadius(main.width, main.height);
  map.frame = roundedPixels(map.width,map.height,9,9);
  layout = {
    main,map,sheet:setupSkySurfaces(map),radar:makeSurface(scanSurface),
    card: knowledge.hidden ? null : makeSurface(cardSurface),
  };
  if (layout.card) {
    const box = cardSurface.getBoundingClientRect();
    const stage = telescope.getBoundingClientRect();
    Object.assign(layout.card,{
      left:box.left-stage.left-telescope.clientLeft,
      top:box.top-stage.top-telescope.clientTop,
      visibleHeight:0, targetHeight:0, fromHeight:0, transitionAt:0,
    });
    revealCard(typedCharacters,true);
    updateCardExtent(performance.now());
  }
  if (lock) {
    const radius = Math.hypot(main.width,main.height);
    if (radius !== lock.radarRadius) {
      lock.radarRadius = radius;
      lock.paintRadar = scene.makeRadar(radius);
    }
    lock.target = lockedPose();
    if (!lock.cameraMoving) Object.assign(camera,lock.target);
  }
  draw();
}

function homeRegion(main) {
  const reference = cover(scene.width,scene.height,276 / 178);
  return cover(scene.width * .98,reference.height * .98,main.width / main.height);
}

const studySky = document.createElement("canvas");
let lastTwinkle = -Infinity;
let lastAudioVisualAt = -Infinity;

function paintStudySky(now, force = false) {
  if (!force && (reducedMotion.matches || document.hidden || now-lastTwinkle < 31)) return;
  if (studySky.width !== view.width || studySky.height !== view.height) {
    studySky.width = view.width;
    studySky.height = view.height;
  }
  scene.render(studySky,camera,layout.crop,true);
  lastTwinkle = now;
  paintView();
}

function paintView() {
  const {main,sheet} = layout;
  const primary = main.context;
  primary.clearRect(0,0,main.width,main.height);
  primary.save();
  primary.clip(main.frame.path);
  if (lock) {
    primary.drawImage(studySky,0,0,main.width,main.height);
  } else {
    primary.drawImage(liveSheet,sheet.left * sheet.scaleX,sheet.top * sheet.scaleY,
      main.width * sheet.scaleX,main.height * sheet.scaleY,0,0,main.width,main.height);
  }
  primary.restore();
  primary.fillStyle = outline;
  primary.fill(main.frame.rim);
  if (!lock) paintViewReticle(main, reticle);
}

function draw() {
  const {main,map,sheet} = layout;
  const home = homeRegion(main);
  const width = home.width / camera.zoom;
  const height = home.height / camera.zoom;
  const crop = {x:camera.x - width / 2,y:camera.y - height / 2,width,height};
  paintLiveSheet(crop);

  layout.crop = crop;
  if (lock) paintStudySky(performance.now(),true);
  else paintView();
  drawMap(crop,main,map);
  if (layout.card) drawCard(sheet);
  const {bounds} = projectedPerseus(camera);
  // The official video pivot registered against the Perseus cutout.
  const scaleX = main.width / (crop.width * camera.zoom);
  const scaleY = main.height / (crop.height * camera.zoom);
  const silhouette = {
    x: main.width / 2 + (bounds.x - scene.width / 2) * scaleX,
    y: main.height / 2 + (bounds.y - scene.height / 2) * scaleY,
    halfWidth: bounds.halfWidth * scaleX,
    halfHeight: bounds.halfHeight * scaleY,
  };
  radarOrigin = {
    x: silhouette.x - .056 * silhouette.halfWidth,
    y: silhouette.y - .016 * silhouette.halfHeight,
    bounds: silhouette,
  };
  drawRadar();
}

const scanSurface = document.querySelector(".scan-surface");
const entry = document.querySelector(".sample-entry");
const enterButton = entry.querySelector("button");
const knowledge = document.querySelector(".knowledge");
const controls = document.querySelector(".controls");
const message = document.querySelector(".study-message");
const loadingLine = message.querySelector(".loading-line");
const loadingStatus = message.querySelector(".loading-status");
const playback = document.querySelector(".playback");
const playButton = playback.querySelector(".play-toggle");
const seek = playback.querySelector(".seek");
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const directions = new Map([
  ["ArrowLeft", [-1,0]], ["ArrowRight", [1,0]],
  ["ArrowUp", [0,-1]], ["ArrowDown", [0,1]],
]);
const down = new Set();
const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
const loadingCopy = ["正在进入深入考察模式","正在加载星体声音","正在加载星体资料"];
const loadingRhythm = [38,53,37,61,43,47];
const cardCharacterMs = 12;
const cardSettleMs = 120;
const audioUnavailable = document.querySelector(".audio-unavailable");
const audioUrl = "perseus-full.m4a";
// Chandra's reference scan makes one clockwise rotation in 30 seconds.
const scanEnd = 30;
seek.max = scanEnd;

function scanAngle(seconds) {
  return 360 * seconds / scanEnd;
}

let lock, targetCenter, radarOrigin, audioContext, audioRequest, audioBuffer, source;
let audioOffset = 0, audioStartedAt = 0, radarElapsed = 0, previousFrame = 0, frame;
let typedCharacters = -1;
let meter, samples, spectrum, meterGain;

const walker = document.createTreeWalker(knowledge.querySelector(".card-sections"),NodeFilter.SHOW_TEXT);
const textNodes = [];
while (walker.nextNode()) {
  const node = walker.currentNode;
  if (node.textContent.trim() && !node.parentElement.closest(".references ul")) textNodes.push(node);
}
const cardText = textNodes.map(node => {
  const text = [...node.textContent];
  const visible = document.createTextNode("");
  const pending = document.createElement("span");
  pending.className = "pending";
  node.replaceWith(visible,pending);
  return {text,visible,pending};
});

const cardLength = cardText.reduce((length,{text}) => length + text.length,0);
const revealRange = document.createRange();

function revealCard(count,resize = false) {
  count = Math.min(cardLength,Math.floor(count));
  if (count === typedCharacters && !resize) return;
  typedCharacters = count;
  let lastVisible;
  for (const {text,visible,pending} of cardText) {
    visible.data = text.slice(0,count).join("");
    pending.textContent = text.slice(count).join("");
    if (visible.length) lastVisible = visible;
    count = Math.max(0,count-text.length);
  }
  const card = layout.card;
  if (!card) return;

  let height = 0;
  if (typedCharacters === cardLength) {
    height = card.height;
  } else if (lastVisible) {
    revealRange.setStart(lastVisible,lastVisible.length-1);
    revealRange.setEnd(lastVisible,lastVisible.length);
    const bottom = revealRange.getBoundingClientRect().bottom + 7;
    height = clamp(Math.ceil(bottom-knowledge.getBoundingClientRect().top),0,card.height);
  }
  const target = resize ? height : Math.max(card.targetHeight,height);
  if (target === card.targetHeight) return;
  card.fromHeight = resize || reducedMotion.matches ? target : card.visibleHeight;
  card.targetHeight = target;
  card.transitionAt = performance.now();
}

function updateCardExtent(now) {
  const card = layout.card;
  if (!card) return;
  const step = clamp((now-card.transitionAt)/cardSettleMs,0,1);
  const height = Math.round(card.targetHeight + (card.fromHeight-card.targetHeight)*(1-step)**3);
  if (card.visibleHeight === height && card.maskSet) return;
  card.visibleHeight = height;
  card.maskSet = true;
  knowledge.style.setProperty("--card-covered",`${card.height-height}px`);
  drawCard(layout.sheet);
}

function projectedPerseus(pose) {
  return scene.projectBodies(pose).find(body => body.id === "perseus");
}

function lockedPose() {
  const pose = {...targetCenter,zoom:5.2,focus:1};
  const {bounds,contour,depth} = projectedPerseus({...pose,zoom:1});
  const home = homeRegion(layout.main);
  let extentX = 0;
  let extentY = 0;
  contour.columns.forEach((column,index) => {
    for (const [first,last] of column) {
      if (last-first < 4) continue;
      const x = bounds.x + (2 * (index+.5) / contour.columns.length-1) * bounds.halfWidth;
      const top = bounds.y + (2 * first / contour.rows-1) * bounds.halfHeight;
      const bottom = bounds.y + (2 * last / contour.rows-1) * bounds.halfHeight;
      extentX = Math.max(extentX,Math.abs(x-scene.width/2));
      extentY = Math.max(extentY,Math.abs(top-scene.height/2),Math.abs(bottom-scene.height/2));
    }
  });
  const maximumScale = Math.min(home.width * .45 / extentX,home.height * .45 / extentY);
  pose.zoom = Math.min(pose.zoom,maximumScale ** ((1-.49*.51)/(1-depth*.51)));
  return pose;
}

function audioTime() {
  if (!source) return audioOffset;
  return (audioOffset + (audioContext.currentTime-audioStartedAt)) % scanEnd;
}

function measureAudio() {
  meter.getFloatTimeDomainData(samples);
  let squares = 0;
  for (const value of samples) squares += value * value;
  const rms = Math.sqrt(squares / samples.length) * meterGain;
  if (rms <= .0003) return {rms,frequency:0};

  meter.getFloatFrequencyData(spectrum);
  const binWidth = audioContext.sampleRate / meter.fftSize;
  const first = Math.max(1,Math.ceil(65 / binWidth));
  const last = Math.min(spectrum.length-2,Math.floor(4200 / binWidth));
  let strongest = first;
  for (let bin = first+1; bin <= last; bin++) {
    if (spectrum[bin] > spectrum[strongest]) strongest = bin;
  }
  const peak = spectrum[strongest];
  if (peak <= -92) return {rms,frequency:0};
  const before = spectrum[strongest-1];
  const after = spectrum[strongest+1];
  const curve = before - 2*peak + after;
  const offset = Number.isFinite(curve) && curve < 0 ? clamp(.5*(before-after)/curve,-.5,.5) : 0;
  return {rms,frequency:(strongest+offset)*binWidth};
}

function drawRadar(seconds = audioTime()) {
  const {context,width,height} = layout.radar;
  context.clearRect(0,0,width,height);
  if (!lock?.started || !radarOrigin) return;

  const angle = scanAngle(seconds) * Math.PI / 180 - Math.PI / 2;
  context.save();
  context.clip(layout.main.frame.path);
  lock.paintRadar(context,{
    ...radarOrigin,angle,seconds:radarElapsed+(source ? audioContext.currentTime-audioStartedAt : 0),...lock.light,
  });
  context.restore();
}

function setPlaybackUI() {
  playButton.dataset.playing = Boolean(source);
  playButton.setAttribute("aria-label",source ? "暂停" : "播放");
  const seconds = audioTime();
  seek.value = seconds;
  seek.style.setProperty("--played",`${100 * seconds / scanEnd}%`);
  if (layout) drawRadar(seconds);
}

function stopAudio() {

  stopCreativeLayer();
  if (!source) return;
  audioOffset = audioTime();
  radarElapsed += audioContext.currentTime-audioStartedAt;
  const oldSource = source;
  source = null;
  oldSource.stop();
  oldSource.disconnect();
}

function startAudio() {
  if (!lock?.ready || lock.exiting || source || audioContext.state !== "running") return;
  audioOffset %= scanEnd;
  const next = audioContext.createBufferSource();
  next.buffer = audioBuffer;
  next.loop = true;
  next.loopEnd = scanEnd;
  next.connect(meter);
  audioStartedAt = audioContext.currentTime;
  next.start(audioStartedAt,audioOffset);
  source = next;
  startCreativeLayer();
  lock.started = true;
  setPlaybackUI();
  requestFrame();
}

function advanceLoading(now) {
  if (now < lock.nextCharacterAt) return;
  const {loadingIndex,textLength,erasing} = lock;
  const text = loadingCopy[loadingIndex];
  const instant = reducedMotion.matches;

  if (erasing) {
    lock.textLength = instant ? 0 : textLength-1;
    loadingLine.textContent = text.slice(text.length-lock.textLength);
    if (lock.textLength) {
      lock.nextCharacterAt = now + 30;
      return;
    }
    lock.loadingIndex++;
    lock.erasing = false;
    loadingLine.classList.remove("typing");
    lock.nextCharacterAt = now + (instant ? 0 : 90);
    return;
  }

  lock.textLength = instant ? text.length : textLength+1;
  loadingLine.textContent = text.slice(0,lock.textLength);
  loadingLine.classList.add("typing");
  if (lock.textLength < text.length) {
    lock.nextCharacterAt = now + loadingRhythm[textLength % loadingRhythm.length];
    return;
  }

  loadingStatus.textContent = text;

  lock.erasing = true;
  lock.nextCharacterAt = now + (instant ? 0 : 380);
}

function scanMeterGain(buffer) {
  const channels = Array.from({length:buffer.numberOfChannels},(_,i) => buffer.getChannelData(i));
  const size = 1024;
  const last = Math.min(buffer.length,Math.floor(scanEnd*buffer.sampleRate));
  const levels = [];
  for (let from = 0; from+size <= last; from += size) {
    let squares = 0;
    for (let i=from; i<from+size; i++) {
      let mono = 0;
      for (const channel of channels) mono += channel[i];
      squares += (mono/channels.length) ** 2;
    }
    const rms = Math.sqrt(squares / size);
    if (rms > .001) levels.push(rms);
  }
  levels.sort((a,b) => a-b);
  // Map strong moments in this full recording to the original ScanLight range.
  // Leave the actual playback signal at its original level.
  const strong = levels[Math.floor((levels.length-1)*.92)] ?? .023;
  return .023 / strong;
}

function prepareAudio() {
  if (!audioContext) {
    audioContext = new AudioContext();
    audioContext.addEventListener("statechange",() => {
      if (lock?.ready && !lock.started) startAudio();
    });
    meter = audioContext.createAnalyser();
    meter.fftSize = 1024;
    meter.smoothingTimeConstant = .76;
    meter.connect(audioContext.destination);
    samples = new Float32Array(meter.fftSize);
    spectrum = new Float32Array(meter.frequencyBinCount);
  }
  audioContext.resume().catch(() => {});
  if (!audioRequest) {
    audioRequest = fetch(audioUrl).then(response => {
      if (!response.ok) throw new Error(`音频载入失败 (${response.status})`);
      return response.arrayBuffer();
    }).then(data => audioContext.decodeAudioData(data)).then(buffer => {
      if (buffer.duration < scanEnd) throw new Error("音轨短于完整扫描时长");
      meterGain = scanMeterGain(buffer);
      // A few milliseconds of taper remove clicks at the loop seam.
      const last = Math.round(scanEnd*buffer.sampleRate)-1;
      const fade = Math.round(.008*buffer.sampleRate);
      for (let channel=0; channel<buffer.numberOfChannels; channel++) {
        const data = buffer.getChannelData(channel);
        for (let sample=0; sample<fade; sample++) {
          const gain = .5-.5*Math.cos(Math.PI*sample/fade);
          data[sample] *= gain;
          data[last-sample] *= gain;
        }
      }
      audioBuffer = buffer;
      if (lock) requestFrame();
    }).catch(() => {
      audioRequest = null;
      if (lock) {
        lock.audioFailed = true;
        requestFrame();
      }
    });
  }
}

function enterStudy() {
  if (!layout || lock) return;
  down.clear();
  reticle.x = reticle.y = 0;
  const start = performance.now();
  lock = {
    from:{...camera},start,cameraMoving:true,ready:false,loadingIndex:0,textLength:0,erasing:false,
    nextCharacterAt:start,light:{rms:0,frequency:0},
  };
  prepareAudio();
  revealCard(0);
  entry.hidden = true;
  controls.hidden = false;
  audioUnavailable.hidden = true;
  playButton.disabled = true;
  seek.disabled = true;
  audioOffset = 0;
  radarElapsed = 0;
  setPlaybackUI();
  loadingStatus.textContent = "";
  loadingLine.classList.remove("typing");
  loadingLine.textContent = "";
  message.hidden = false;
  setLayout();
  requestFrame();
}

function exitStudy() {
  if (!lock) return;
  if(window.onLinkedStudyExit) window.linkedExitPose={...camera};
  stopAudio();
  Object.assign(camera,lock.from);
  lock = null;
  knowledge.hidden = true;
  controls.hidden = true;
  message.hidden = true;
  playback.hidden = true;
  audioUnavailable.hidden = true;
  entry.hidden = false;
  enterButton.focus({preventScroll:true});
  setLayout();
  window.onLinkedStudyExit?.();
}

function updateStudy(now) {
  const elapsed = now - lock.start;
  const progress = reducedMotion.matches ? 1 : clamp(elapsed / 1050,0,1);
  if (lock.cameraMoving) {
    const {from,target} = lock;
    const t = progress * progress * (3 - 2 * progress);
    camera.x = from.x + (target.x - from.x) * t;
    camera.y = from.y + (target.y - from.y) * t;
    camera.zoom = from.zoom * (target.zoom / from.zoom) ** t;
    camera.focus = t;
    if (progress === 1) lock.cameraMoving = false;
    draw();
  }
  if (lock.ready || lock.loadingFinishedWithError) return;
  if (lock.loadingIndex < loadingCopy.length) {
    advanceLoading(now);
  } else if (lock.cardStart === undefined) {
    if (now < lock.nextCharacterAt) return;
    lock.cardStart = now;
    playback.hidden = false;
    playback.style.animation="none";
    playback.style.clipPath="inset(0 100% 0 0)";
    message.hidden = true;
    knowledge.hidden = false;
    setLayout();
  } else {
    playback.style.clipPath=`inset(0 ${100*(1-clamp((now-lock.cardStart)/(cardLength*cardCharacterMs+cardSettleMs),0,1))}% 0 0)`;
    if (lock.cardCompleteAt === undefined) {
      revealCard(reducedMotion.matches ? cardLength : 1 + (now-lock.cardStart)/cardCharacterMs);

      if (typedCharacters < cardLength) return;
      lock.cardCompleteAt = now + (reducedMotion.matches ? 0 : cardSettleMs);
    }
    if (now < lock.cardCompleteAt) return;
    playback.style.clipPath="none";
    if (lock.audioFailed) {
      lock.loadingFinishedWithError = true;
      audioUnavailable.hidden = false;
    } else if (audioBuffer) {
      lock.ready = true;
      playButton.disabled = false;
      seek.disabled = false;
      startAudio();
    }
  }
}

function requestFrame() {
  if (!frame) {
    previousFrame = performance.now();
    frame = requestAnimationFrame(tick);
  }
}

function tick(now) {
  const step = Math.min(40,Math.max(0,now - previousFrame));
  previousFrame = now;
  frame = 0;
  if (lock?.exiting) return;
  if (lock) {
    updateStudy(now);
    updateCardExtent(now);
    paintStudySky(now);
    if (source && now-lastAudioVisualAt>=1000/30) {
      lastAudioVisualAt=now;
      lock.light = measureAudio();
      setPlaybackUI();
    }
  } else {
    let x = 0;
    let y = 0;
    for (const key of down) {
      const [dx,dy] = directions.get(key);
      x += dx;
      y += dy;
    }
    const distance = Math.hypot(x,y);
    const easing = 1 - Math.exp(-step / 64);
    const travel = layout.main.width * reticleTravel;
    const targetX = distance ? x / distance * travel : 0;
    const targetY = distance ? y / distance * travel : 0;
    const wasOffCenter = reticle.x !== 0 || reticle.y !== 0;
    reticle.x += (targetX - reticle.x) * easing;
    reticle.y += (targetY - reticle.y) * easing;
    if (!distance && Math.hypot(reticle.x, reticle.y) <= .15) reticle.x = reticle.y = 0;
    if (distance) {
      const speed = step * .7 / (distance * camera.zoom);
      camera.x += x * speed;
      camera.y += y * speed;
      draw();
    } else if (wasOffCenter) {
      paintView();
    }
  }
  if (lock || down.size || reticle.x !== 0 || reticle.y !== 0) {
    frame = requestAnimationFrame(tick);
  }
}

playButton.addEventListener("click", async () => {
  if (!lock?.ready) return;
  if (source) {
    stopAudio();
    setPlaybackUI();
    return;
  }
  const session = lock;
  await audioContext.resume().catch(() => {});
  if (lock === session) startAudio();
});
seek.addEventListener("input", () => {
  if (!lock?.ready) return;
  const next = Number(seek.value);
  const playing = Boolean(source);
  stopAudio();
  audioOffset = next;
  lock.paintRadar = scene.makeRadar(lock.radarRadius);
  lock.light = {rms:0,frequency:0};
  if (playing) startAudio();
  setPlaybackUI();
});
enterButton.addEventListener("click",enterStudy);
controls.querySelector("button").addEventListener("click",() => exitStudy());
window.addEventListener("keydown",event => {
  if (!layout || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.code === "Space" && !lock && !event.repeat) {
    event.preventDefault();
    enterStudy();
  } else if (event.key === "Escape" && lock) {
    event.preventDefault();
    exitStudy();
  } else if (directions.has(event.key) && !lock) {
    event.preventDefault();
    down.add(event.key);
    requestFrame();
  }
});
window.addEventListener("keyup",event => down.delete(event.key));
window.addEventListener("blur",() => down.clear());
view.addEventListener("wheel",event => {
  if (!layout) return;
  event.preventDefault();
  if (lock) return;
  const box = view.getBoundingClientRect();
  const home = homeRegion(layout.main);
  const x = ((event.clientX-box.left)/box.width-.5) * home.width;
  const y = ((event.clientY-box.top)/box.height-.5) * home.height;
  const oldZoom = camera.zoom;
  const speed = event.deltaMode ? .035 : .0015;
  const upper = scene.maxZoom(camera,camera.x+x/oldZoom,camera.y+y/oldZoom);
  camera.zoom = clamp(oldZoom * Math.exp(-event.deltaY * speed),.75,Math.max(upper,oldZoom));
  camera.x += x * (1/oldZoom-1/camera.zoom);
  camera.y += y * (1/oldZoom-1/camera.zoom);
  draw();
},{passive:false});

connectScene().then(renderer => {
  scene = renderer;
  targetCenter = centerOnPerseus();
  Object.assign(camera,{x:targetCenter.x-135,y:targetCenter.y+65,zoom:1.55});
  setLayout();
  status.hidden = true;
  enterButton.disabled = false;
  const observer = new ResizeObserver(setLayout);
  observer.observe(telescope);
  observer.observe(view);
  observer.observe(mapSky);
}).catch(error => {
  sourceFrame.remove();
  status.textContent = `${error.message}。请通过本地网页预览地址打开。`;
});

// Original project accompaniment; independent of the observed pressure-wave data.
let creativeTimer, creativeNodes=[], creativeNext=0;
const creativeMotif=[60,67,64,62,60,69,67,64];
function stopCreativeLayer(){
  clearInterval(creativeTimer);creativeTimer=undefined;
  for(const node of creativeNodes){try{node.stop();}catch{}}
  creativeNodes=[];
}
function startCreativeLayer(){
  stopCreativeLayer();
  creativeNext=Math.ceil(audioOffset/3);
  const schedule=()=>{
    if(!source)return;
    const position=audioOffset+audioContext.currentTime-audioStartedAt;
    while(creativeNext*3<position+.15){
      const beat=creativeNext++;
      const when=audioStartedAt+beat*3-audioOffset;
      if(when<audioContext.currentTime-.02)continue;
      creativeNodes=creativeNodes.filter(node=>!node.finished);
      for(const [partial,level] of [[1,.018],[2,.003]]){
        const osc=audioContext.createOscillator(),gain=audioContext.createGain();
        osc.type='sine';osc.frequency.value=440*2**((creativeMotif[beat%8]-69)/12)*partial;
        gain.gain.setValueAtTime(.00001,when);
        gain.gain.exponentialRampToValueAtTime(level,when+.06);
        gain.gain.exponentialRampToValueAtTime(.00001,when+2.7);
        osc.connect(gain).connect(meter);osc.start(when);osc.stop(when+2.8);
        osc.onended=()=>{osc.finished=true;osc.disconnect();gain.disconnect();};
        creativeNodes.push(osc);
      }
    }
  };
  schedule();creativeTimer=setInterval(schedule,50);
}
