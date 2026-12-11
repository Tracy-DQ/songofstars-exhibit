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
  if (new URLSearchParams(location.search).has("linked") &&
    window.parent!==window && window.parent.linkedFieldScene) return window.parent.linkedFieldScene;
  sourceFrame.src=sourceFrame.dataset.src;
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

function frameBand(x, frame) {
  if (frame.radiusX <= 0 || frame.radiusY <= 0) return [0, frame.height];
  const corner = Math.max(0, frame.radiusX - x, x - (frame.width - frame.radiusX));
  const top = frame.radiusY * (1 - Math.sqrt(Math.max(0, 1 - (corner / frame.radiusX) ** 2)));
  return [top, frame.height - top];
}

function overlapsBody(body, pose, crop, scene, frame) {
  const sx = frame.width / (crop.width * pose.zoom);
  const sy = frame.height / (crop.height * pose.zoom);
  const left = scene.width / 2 + (crop.x - pose.x) * pose.zoom;
  const top = scene.height / 2 + (crop.y - pose.y) * pose.zoom;
  const {bounds:{x,y,halfWidth,halfHeight},contour:{columns,rows}} = body;
  const originX = (x - halfWidth - left) * sx;
  const originY = (y - halfHeight - top) * sy;
  const dx = halfWidth * 2 * sx / columns.length;
  const dy = halfHeight * 2 * sy / rows;
  return columns.some((column,index) => {
    const x0 = originX + dx*index;
    if (x0>=frame.width || x0+dx<=0) return false;
    return column.some(([first,last]) => {
      for (let n=0;n<3;n++) {
        const a=Math.max(0,x0+dx*n/3), b=Math.min(frame.width,x0+dx*(n+1)/3);
        if (b<=a) continue;
        const [upper,lower]=frameBand((a+b)/2,frame);
        if (originY+last*dy>upper && originY+first*dy<lower) return true;
      }
      return false;
    });
  });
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
  if (lock) lock.paintRadar=scene.makeFieldRadar(Math.hypot(main.width,main.height));
  draw();
}

function homeRegion(main) {
  const reference = cover(scene.width,scene.height,276 / 178);
  return cover(scene.width * .98,reference.height * .98,main.width / main.height);
}

const studySky = document.createElement("canvas");
let lastTwinkle = -Infinity;
let lastStudyMap = -Infinity;
let studyMapVersion = -1;
let studySkyVersion = -1;

function paintStudySky(now, force = false) {
  if (!force && (document.hidden || now-lastTwinkle<31 ||
      (reducedMotion.matches && studySkyVersion===scene.skyVersion))) return;
  if (studySky.width !== view.width || studySky.height !== view.height) {
    studySky.width = view.width;
    studySky.height = view.height;
  }
  scene.render(studySky,camera,layout.crop,true);
  studySkyVersion=scene.skyVersion;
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
}

function draw() {
  const {main,map,sheet} = layout;
  const home = homeRegion(main);
  const width = home.width / camera.zoom;
  const height = home.height / camera.zoom;
  const crop = {x:camera.x - width / 2,y:camera.y - height / 2,width,height};
  scene.setFieldViewport(camera,crop,main);
  paintLiveSheet(crop);

  layout.crop = crop;
  if (lock) paintStudySky(performance.now(),true);
  else paintView();
  drawMap(crop,main,map);
  studyMapVersion=scene.mapSkyVersion;
  lastStudyMap=performance.now();
  if (layout.card) drawCard(sheet);
  if (lock) {
    lock.stars=fieldStars();
  } else {
    updateEntry();
    const primary = main.context;
    primary.beginPath();
    primary.setLineDash([2,2]);
    primary.strokeStyle="rgba(167,178,194,.8)";
    primary.arc(main.width/2,main.height/2,Math.min(46,main.width*.1),0,2*Math.PI);
    primary.stroke();
    primary.setLineDash([]);
  }
  drawRadar();
}


const scanSurface = document.querySelector(".scan-surface");
const entry = document.querySelector(".sample-entry");
const enterButton = entry.querySelector("button");
const knowledge = document.querySelector(".knowledge");
const controls = document.querySelector(".field-exit");
const fieldHelp = document.querySelector(".field-help");
const fieldStatus = entry.querySelector(".field-status");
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
const loadingCopy = ["正在进入深度考察模式","正在载入声音化规则","正在载入交互星辰","请用鼠标拖动星辰创作宇宙声音"];
const loadingRhythm = [38,53,37,61,43,47];
const cardCharacterMs = 12;
const cardSettleMs = 120;
const audioUnavailable = document.querySelector(".audio-unavailable");
const cycle = 12;
const tau = 2*Math.PI;
let lock, sound, drag, frame, previousFrame = 0, typedCharacters = -1;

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
  if (loadingIndex === 1 && playback.hidden) {
    playback.style.setProperty("--reveal","0%");
    playback.hidden = false;
  }
  if (lock.textLength < text.length) {
    lock.nextCharacterAt = now + loadingRhythm[textLength % loadingRhythm.length];
    return;
  }

  loadingStatus.textContent = text;

  lock.erasing = true;
  lock.nextCharacterAt = now + (instant ? 0 : 380);
}

const fieldTargets = {vela:"船帆座脉冲星",perseus:"英仙座星系团中心星系（NGC 1275）",gen:"Gen*"};

function visibleTargets() {
  return scene.projectBodies(camera).filter(body =>
    overlapsBody(body,camera,layout.crop,scene,layout.main));
}

function canExplore() {
  return visibleTargets().length===0;
}

function updateEntry() {
  const targets=visibleTargets();
  const names=targets.map(body=>fieldTargets[body.id]);
  fieldStatus.textContent=names.length ? `视野中出现${names.join("、")}` : "您已进入可交互星空";
  enterButton.disabled=names.length>0;
}

function projection() {
  const {main,crop}=layout;
  return {
    left:scene.width/2+(crop.x-camera.x)*camera.zoom,
    top:scene.height/2+(crop.y-camera.y)*camera.zoom,
    sx:main.width/(crop.width*camera.zoom),
    sy:main.height/(crop.height*camera.zoom),
  };
}

function insideFrame(x,y) {
  const {main}=layout;
  const [top,bottom]=frameBand(x,main);
  return x>=0 && x<=main.width && y>=top && y<=bottom;
}

function fieldStars() {
  const {left,top,sx,sy}=projection();
  return scene.editableStars(camera)
    .map(star=>({...star,x:(star.x-left)*sx,y:(star.y-top)*sy}))
    .filter(star=>insideFrame(star.x,star.y));
}

function starPosition(star) {
  const {width,height}=layout.main;
  const x=star.x-width/2,y=star.y-height/2;
  return {
    angle:(Math.atan2(x,-y)+tau)%tau,
    radius:clamp(Math.hypot(x,y)/Math.hypot(width/2,height/2),0,1),
  };
}

function drawRadar() {
  const {context,width,height}=layout.radar;
  context.clearRect(0,0,width,height);
  if (!lock?.started) return;
  const angle=(lock.elapsed%cycle)/cycle*tau-Math.PI/2;
  const lighting=lock.voices.map(voice=>{
    const point=lock.stars.find(star=>star.id===voice.id);
    return {
      ...voice,...point,scale:1,age:lock.elapsed-voice.onset,
      rms:sound.envelope(voice.kind,voice.duration,lock.elapsed-voice.onset,voice.strength),
    };
  });
  context.save();
  context.clip(layout.main.frame.path);
  lock.paintRadar(context,width/2,height/2,angle,lock.elapsed*1000,lighting,
    lock.dustLevels,lock.dustAt,sound.cloudSpectrum());
  context.restore();
}

function setPlaybackUI(seconds) {
  seek.value=seconds;
  seek.style.setProperty("--played",`${100*seconds/cycle}%`);
  playButton.dataset.playing=Boolean(lock?.running);
  playButton.setAttribute("aria-label",lock?.running ? "暂停" : "播放");
  drawRadar();
}

function elapsedTime() {
  return sound.context.currentTime-lock.origin;
}

function updateDustAudio() {
  const {main} = layout;
  const {left,top,sx,sy} = projection();
  const sample = scene.fieldDust(camera);
  const angle = (lock.elapsed%cycle)/cycle*tau-Math.PI/2;
  const distance = Math.hypot(main.width,main.height)/2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const positionAt = distance => [main.width/2+cos*distance,main.height/2+sin*distance];
  const sampleAt = (x,y) => sample(left+x/sx,top+y/sy);
  lock.dustAt = offset => {
    const [x,y] = positionAt(offset);
    return insideFrame(x,y) ? sampleAt(x,y) : [0,0];
  };
  let cool = 0;
  let warm = 0;
  let count = 0;
  for (let step=0;step<24;step++) {
    const [x,y] = positionAt(distance*(step+.5)/24);
    if (!insideFrame(x,y)) break;
    const [localCool,localWarm] = sampleAt(x,y);
    cool += localCool;
    warm += localWarm;
    count++;
  }
  lock.dustLevels = count ? [clamp(cool/(count*43),0,1),clamp(warm/(count*36),0,1)] : [0,0];
  sound.cloudLevel(...lock.dustLevels);
}

function advancePlayback() {
  const elapsed=elapsedTime();
  const now=sound.context.currentTime;
  // After a throttled frame, skip angles that passed well before the current sweep.
  const sweptFrom=Math.max(lock.lastElapsed,elapsed-.18);
  lock.elapsed=elapsed;
  updateDustAudio();
  lock.voices=lock.voices.filter(voice=>voice.onset+voice.duration>elapsed);
  for (const star of lock.stars) {
    const {angle,radius}=starPosition(star);
    const offset=cycle*angle/tau;
    const turn=Math.floor((elapsed-offset)/cycle);
    const onset=turn*cycle+offset;
    if (turn<0 || onset<=sweptFrom || lock.lastLoop.get(star.id)===turn) continue;
    const kind=star.kind;
    const midi=sound.pitch(1-radius);
    const duration=(star.large ? [1.14,.79,1.04] : [.77,.56,.81])[kind];
    const strength=(star.large ? 1 : .82)*[1,.92,.83][kind];
    const cancel=sound.note(midi,kind,duration,now+.004,strength,.36*(2*star.x/layout.main.width-1));
    lock.voices.push({...star,onset:elapsed,midi,kind,duration,strength,cancel});
    lock.lastLoop.set(star.id,turn);
  }
  lock.lastElapsed=elapsed;
  setPlaybackUI(elapsed%cycle);
}

function stopPlayback() {
  if (lock.running) lock.elapsed=elapsedTime();
  lock.running=false;
  lock.dustLevels=[0,0];
  sound?.cloudLevel(0,0);
  for (const voice of lock.voices) voice.cancel();
  lock.voices=[];
  setPlaybackUI(lock.elapsed%cycle);
}

async function togglePlayback() {
  if (!lock?.ready || lock.exiting) return;
  if (lock.running) {
    stopPlayback();
    return;
  }
  const session=lock;
  if (session.starting) {
    sound?.context.resume().catch(() => {});
    return;
  }
  session.starting=true;
  try {
    sound ??= scene.createFieldSound();
    await sound.context.resume();
    if (lock!==session || session.exiting) return;
    if (sound.context.state!=="running") throw Error("AudioContext unavailable");
    audioUnavailable.hidden=true;
    if (session.elapsed===cycle && session.atEnd) session.elapsed=0;
    session.atEnd=false;
    session.origin=sound.context.currentTime-session.elapsed;
    session.lastElapsed=session.elapsed===0 ? -.001 : session.elapsed;
    session.running=true;
    session.started=true;
    updateDustAudio();
    setPlaybackUI(session.elapsed%cycle);
    requestFrame();
  } catch {
    if (lock===session && !session.exiting) audioUnavailable.hidden=false;
  } finally {
    session.starting=false;
  }
}

function framePoint(event) {
  const box=view.getBoundingClientRect();
  return {x:(event.clientX-box.left)*layout.main.width/box.width,
    y:(event.clientY-box.top)*layout.main.height/box.height};
}

function hitStar(x,y) {
  if (!insideFrame(x,y)) return null;
  let nearest=null, distance=Infinity;
  for (const star of lock.stars) {
    const gap=Math.hypot(star.x-x,star.y-y);
    if (gap<(star.large ? 19 : 13) && gap<distance) {
      nearest=star;
      distance=gap;
    }
  }
  return nearest;
}

function clearDrag() {
  if (!drag) return;
  const {pointer}=drag;
  drag=null;
  delete view.dataset.dragging;
  if (view.hasPointerCapture(pointer)) view.releasePointerCapture(pointer);
}

view.addEventListener("pointerdown",event=>{
  if (!lock?.cardStart || event.button!==0 || drag) return;
  const {x,y}=framePoint(event);
  const star=hitStar(x,y);
  if (!star) return;
  drag={id:star.id,pointer:event.pointerId,dx:star.x-x,dy:star.y-y};
  view.setPointerCapture(event.pointerId);
  view.dataset.dragging="";
  event.preventDefault();
});
view.addEventListener("pointermove",event=>{
  if (!lock?.cardStart) return;
  const point=framePoint(event);
  if (!drag) {
    view.toggleAttribute("data-hover",Boolean(hitStar(point.x,point.y)));
    return;
  }
  if (event.pointerId!==drag.pointer) return;
  const {left,top,sx,sy}=projection();
  const x=clamp(point.x+drag.dx,4,layout.main.width-4);
  const [upper,lower]=frameBand(x,layout.main);
  const y=clamp(point.y+drag.dy,upper+4,lower-4);
  scene.moveStar(camera,drag.id,left+x/sx,top+y/sy);
  draw();
});
for (const name of ["pointerup","pointercancel","lostpointercapture"]) {
  view.addEventListener(name,event=>{if (drag?.pointer===event.pointerId) clearDrag();});
}
view.addEventListener("pointerleave",()=>delete view.dataset.hover);

playButton.addEventListener("click",togglePlayback);
seek.addEventListener("input",()=>{
  if (!lock?.ready) return;
  const selected=Number(seek.value);
  const offset=lock.running ? selected%cycle : selected;
  lock.atEnd=offset===cycle;
  for (const voice of lock.voices) voice.cancel();
  lock.voices=[];
  lock.lastLoop.clear();
  lock.elapsed=offset;
  lock.lastElapsed=offset;
  lock.paintRadar=scene.makeFieldRadar(Math.hypot(layout.main.width,layout.main.height));
  if (lock.running) {
    lock.origin=sound.context.currentTime-offset;
    updateDustAudio();
  }
  setPlaybackUI(offset);
});

function enterStudy() {
  if (!layout || lock || !canExplore()) return;
  down.clear();
  lock = {
    loadingIndex:0,textLength:0,erasing:false,nextCharacterAt:performance.now(),
    elapsed:0,lastElapsed:-.001,voices:[],lastLoop:new Map(),dustLevels:[0,0],
  };
  // Unlock the audio context in the entry gesture. Playback starts after the reveal.
  try {
    sound ??= scene.createFieldSound();
    sound.context.resume().catch(() => {});
  } catch {
    // The play control can retry if the context could not be created.
  }
  revealCard(0);
  entry.hidden=true;
  fieldHelp.hidden=true;
  controls.hidden=false;
  playButton.disabled=true;
  seek.disabled=true;
  audioUnavailable.hidden=true;
  loadingLine.textContent="";
  loadingLine.classList.remove("typing");
  loadingStatus.textContent="";
  message.hidden=false;
  setPlaybackUI(0);
  setLayout();
  requestFrame();
}

function exitStudy() {
  if (!lock) return;
  if(window.onLinkedStudyExit) window.linkedExitPose={...camera};
  stopPlayback();
  clearDrag();
  lock=null;
  delete view.dataset.editable;
  delete view.dataset.hover;
  knowledge.hidden=true;
  controls.hidden=true;
  message.hidden=true;
  playback.hidden=true;
  audioUnavailable.hidden=true;
  fieldHelp.hidden=false;
  entry.hidden=false;
  enterButton.focus({preventScroll:true});
  setLayout();
  window.onLinkedStudyExit?.();
}

function updateStudy(now) {
  if (lock.ready) return;
  if (lock.loadingIndex<loadingCopy.length) {
    advanceLoading(now);
  } else if (lock.cardStart===undefined) {
    if (now<lock.nextCharacterAt) return;
    lock.cardStart=now;
    message.hidden=true;
    knowledge.hidden=false;
    view.dataset.editable="";
    setLayout();
  } else {
    revealCard(reducedMotion.matches ? cardLength : 1+(now-lock.cardStart)/cardCharacterMs);
  }
}

function updatePlaybackReveal() {
  if (playback.hidden || lock.ready) return;
  const card = layout.card;
  const line = loadingCopy[lock.loadingIndex];
  const progress = card
    ? .34 + .66 * (.8 * typedCharacters/cardLength + .2 * card.visibleHeight/card.height)
    : line ? .34 * (lock.loadingIndex-1 + (lock.erasing ? 1 : lock.textLength/line.length))
      / (loadingCopy.length-1) : .34;
  playback.style.setProperty("--reveal",`${100*clamp(progress,0,1)}%`);
  if (card && typedCharacters===cardLength && card.visibleHeight===card.height) {
    lock.ready=true;
    playButton.disabled=false;
    seek.disabled=false;
    void togglePlayback();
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
    updatePlaybackReveal();
    paintStudySky(now);
    if (studyMapVersion!==scene.mapSkyVersion && now-lastStudyMap>=150) {
      drawMap(layout.crop,layout.main,layout.map);
      studyMapVersion=scene.mapSkyVersion;
      lastStudyMap=now;
    }
    if (lock.running) advancePlayback();
  } else if (down.size) {
    let x = 0;
    let y = 0;
    for (const key of down) {
      const [dx,dy] = directions.get(key);
      x += dx;
      y += dy;
    }
    const distance = Math.hypot(x,y);
    if (distance) {
      const speed = step * .7 / (distance * camera.zoom);
      camera.x += x * speed;
      camera.y += y * speed;
      draw();
    }
  }
  if (lock || down.size) frame=requestAnimationFrame(tick);
}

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
  Object.assign(camera,{x:-360,y:scene.height*.5,zoom:1.08});
  setLayout();
  status.hidden = true;
  updateEntry();
  const observer = new ResizeObserver(setLayout);
  observer.observe(telescope);
  observer.observe(view);
  observer.observe(mapSky);
}).catch(error => {
  sourceFrame.remove();
  status.textContent = `${error.message}。请通过本地网页预览地址打开。`;
});

// Stylized audio visualization; these rings are not observed pressure-wave data.

