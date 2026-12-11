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
const camera = {x: 0, y: 0, zoom: 1};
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
const waveBackground = document.createElement("canvas");
const waveForeground = document.createElement("canvas");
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

function paintLiveSheet(crop, shimmer = false) {
  const {main, sheet} = layout;
  const scaleX = crop.width / main.width;
  const scaleY = crop.height / main.height;
  const region = {
    x: crop.x - sheet.left * scaleX,
    y: crop.y - sheet.top * scaleY,
    width: sheet.width * scaleX,
    height: sheet.height * scaleY,
  };
  scene.render(liveSheet, camera, region, shimmer);
}

function paintPeripheral() {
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
    main,map,sheet:setupSkySurfaces(map),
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
    lock.target = fittedGenPose();
    if (!lock.cameraMoving) Object.assign(camera,lock.target);
  }
  draw();
}

function homeRegion(main) {
  const reference = cover(scene.width,scene.height,276 / 178);
  return cover(scene.width * .98,reference.height * .98,main.width / main.height);
}

let lastTwinkle = -Infinity;
let lastFlightDetails = -Infinity;

function paintStudyStars(now, force = false) {
  if (!force && (reducedMotion.matches || document.hidden || now-lastTwinkle < 31)) return;
  if (waveForeground.width !== view.width || waveForeground.height !== view.height) {
    waveForeground.width = view.width;
    waveForeground.height = view.height;
  }
  scene.render(waveForeground,camera,layout.crop,true,lock.wavesVisible ? "foreground" : "all");
  lastTwinkle = now;
}

function draw() {
  const {main,map,sheet} = layout;
  const home = homeRegion(main);
  const width = home.width / camera.zoom;
  const height = home.height / camera.zoom;
  const crop = {x:camera.x - width / 2,y:camera.y - height / 2,width,height};
  layout.crop = crop;
  const now = performance.now();
  const moving = Boolean(lock?.cameraMoving);
  paintLiveSheet(crop, moving);
  if (!moving && lock) paintStudyStars(now, true);

  if (!moving && lock?.wavesVisible) {
    if (waveBackground.width !== view.width || waveBackground.height !== view.height) {
      waveBackground.width = view.width;
      waveBackground.height = view.height;
    }
    scene.render(waveBackground,camera,crop,false,"background");
    const {bounds} = projectedGen(camera);
    const scaleX = main.width / (crop.width * camera.zoom);
    const scaleY = main.height / (crop.height * camera.zoom);
    const x = main.width / 2 + (bounds.x - .278*bounds.halfWidth - scene.width / 2) * scaleX;
    const y = main.height / 2 + (bounds.y + .330*bounds.halfHeight - scene.height / 2) * scaleY;
    pressureWave.configure(view.width,view.height,main.width,main.height,x,y);
  }
  paintView();
  if (!moving || now - lastFlightDetails >= 100) {
    paintPeripheral();
    drawMap(crop,main,map);
    lastFlightDetails = now;
  } else {
    showViewMagnification(camera.zoom);
  }
  if (layout.card) drawCard(sheet);
}

function paintView() {
  const {main,sheet} = layout;
  const primary = main.context;
  primary.clearRect(0,0,main.width,main.height);
  primary.save();
  primary.clip(main.frame.path);
  if (!lock?.cameraMoving && lock?.wavesVisible) {
    for (const layer of [waveBackground,pressureWave.canvas,waveForeground]) {
      primary.drawImage(layer,0,0,main.width,main.height);
    }
  } else if (lock && !lock.cameraMoving) {
    primary.drawImage(waveForeground,0,0,main.width,main.height);
  } else {
    primary.drawImage(liveSheet,sheet.left * sheet.scaleX,sheet.top * sheet.scaleY,
      main.width * sheet.scaleX,main.height * sheet.scaleY,0,0,main.width,main.height);
  }
  primary.restore();
  primary.fillStyle = outline;
  primary.fill(main.frame.rim);
}

const entry = document.querySelector(".sample-entry");
const enterButton = entry.querySelector("button");
const knowledge = document.querySelector(".knowledge");
const controls = document.querySelector(".controls");
const message = document.querySelector(".study-message");
const loadingLine = message.querySelector(".loading-line");
const loadingStatus = message.querySelector(".loading-status");
const playback = document.querySelector(".playback");
const frequencyTrack = playback.querySelector(".frequency-track");
const segments = Array.from({length:36},() => document.createElement("span"));
frequencyTrack.append(...segments);
frequencyTrack.style.setProperty("--segments",segments.length);
let litSegments = -1;
const waveSound = new PressureWaveSound();
const pressureWave = createPressureWave(view,waveSound);
const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const directions = new Map([
  ["ArrowLeft", [-1,0]], ["ArrowRight", [1,0]],
  ["ArrowUp", [0,-1]], ["ArrowDown", [0,1]],
]);
const down = new Set();
const clamp = (value,min,max) => Math.min(max,Math.max(min,value));
const loadingCopy = ["正在进入深度探索模式","正在获取 Gen* 压力波信号","请通过鼠标对压力波进行干扰"];
const loadingRhythm = [38,53,37,61,43,47];
const cardCharacterMs = 12;
const cardSettleMs = 120;
const audioUnavailable = document.querySelector(".audio-unavailable");
const lowestPitch = 82;
const highestPitch = lowestPitch * (170 / 29) ** .58;

let lock;
let previousFrame = 0;
let frame;
let typedCharacters = -1;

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
  const count = card.height ? Math.floor(segments.length*height/card.height) : 0;
  segments.forEach((segment,index) => segment.toggleAttribute("data-revealed",index<count));
  card.maskSet = true;
  knowledge.style.setProperty("--card-covered",`${card.height-height}px`);
  drawCard(layout.sheet);
}

function projectedGen(pose) {
  return scene.projectBodies(pose).find(body => body.id === "gen");
}

function fittedGenPose() {
  const neutral = {x:scene.width/2,y:scene.height/2,zoom:1};
  const {bounds,contour,depth} = projectedGen(neutral);
  let left = contour.columns.length, right = 0, top = contour.rows, bottom = 0;
  contour.columns.forEach((column,index) => {
    for (const [first,last] of column) {
      left = Math.min(left,index);
      right = Math.max(right,index+1);
      top = Math.min(top,first);
      bottom = Math.max(bottom,last);
    }
  });
  const imageWidth = 2*bounds.halfWidth;
  const imageHeight = 2*bounds.halfHeight;
  const home = homeRegion(layout.main);
  const width = imageWidth*(right-left)/contour.columns.length;
  const height = imageHeight*(bottom-top)/contour.rows;
  const scale = Math.min(home.width*.68/width,home.height*.72/height);
  return {
    x:bounds.x + imageWidth*((left+right)/(2*contour.columns.length)-.5),
    y:bounds.y + imageHeight*((top+bottom)/(2*contour.rows)-.5),
    zoom:scale ** ((1-.49*.51)/(1-depth*.51)),
  };
}

function updateCamera(now) {
  if (!lock.cameraMoving) return;
  const {from,target,cameraStartedAt} = lock;
  const progress = reducedMotion.matches ? 1 : clamp((now-cameraStartedAt)/1050,0,1);
  const t = progress * progress * (3 - 2*progress);
  camera.x = from.x + (target.x-from.x)*t;
  camera.y = from.y + (target.y-from.y)*t;
  camera.zoom = from.zoom * (target.zoom/from.zoom) ** t;
  camera.focus = t;
  if (progress === 1) lock.cameraMoving = false;
  draw();
}

function updateFrequency() {
  const pitch = waveSound.pitch;
  const ratio = pitch ? clamp(Math.log(pitch / lowestPitch) / Math.log(highestPitch / lowestPitch),0,1) : 0;
  // Give the low end more room, where small wave disturbances change the pitch.
  const length = pitch ? 14 + 86 * Math.sqrt(ratio) : 0;
  const count = Math.round(length*segments.length/100);
  if (count !== litSegments) {
    litSegments = count;
    segments.forEach((segment,index) => segment.toggleAttribute("data-lit",index<count));
  }
  frequencyTrack.setAttribute("aria-valuenow",Math.round(ratio * 100));
  if (pitch) frequencyTrack.setAttribute("aria-valuetext",`${Math.round(pitch)} Hz`);
  else frequencyTrack.removeAttribute("aria-valuetext");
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
  if (loadingIndex === 1 && textLength === 0) {
    lock.wavesVisible = true;
    pressureWave.start();
    draw();
  }
  if (lock.textLength < text.length) {
    lock.nextCharacterAt = now + loadingRhythm[textLength % loadingRhythm.length];
    return;
  }

  loadingStatus.textContent = text;
  lock.erasing = true;
  lock.nextCharacterAt = now + (instant ? 0 : 380);
}

function enterStudy() {
  if (!layout || lock) return;
  down.clear();
  const now = performance.now();
  const session = {
    from:{...camera},target:fittedGenPose(),cameraMoving:true,cameraStartedAt:now,
    loadingIndex:0,textLength:0,erasing:false,nextCharacterAt:now,
  };
  lock = session;
  // Unlock audio while the space/click gesture is still active.
  waveSound.prime().then(() => {
    if (lock === session && !session.exiting) waveSound.enabled = Boolean(session.active);
    session.audioReady = true;
  }).catch(() => {
    if (lock === session) audioUnavailable.hidden = false;
  });
  revealCard(0);
  entry.hidden = true;
  controls.hidden = false;
  audioUnavailable.hidden = true;
  updateFrequency();
  loadingStatus.textContent = "";
  loadingLine.classList.remove("typing");
  loadingLine.textContent = "";
  message.hidden = false;
  requestFrame();
}

function exitStudy() {
  if (!lock) return;
  if(window.onLinkedStudyExit) window.linkedExitPose={...camera};
  delete camera.focus;
  Object.assign(camera,lock.from);
  lock = null;
  waveSound.enabled = false;
  waveSound.silence();
  pressureWave.stop();
  delete view.dataset.interactive;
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
  updateCamera(now);
  if (lock.loadingIndex < loadingCopy.length) {
    advanceLoading(now);
  } else if (lock.cardStart === undefined) {
    if (now < lock.nextCharacterAt) return;
    lock.cardStart = now;
    message.hidden = true;
    knowledge.hidden = false;
    segments.forEach(segment => segment.removeAttribute("data-revealed"));
    playback.hidden = false;
    setLayout();
  } else if (typedCharacters < cardLength) {
    revealCard(reducedMotion.matches ? cardLength : 1 + (now-lock.cardStart)/cardCharacterMs);
  }
}

function updateWaveReveal() {
  if (lock.active) return 1;
  const card = layout.card;
  if (card && typedCharacters === cardLength && card.visibleHeight === card.height) {
    lock.active = true;
    view.dataset.interactive = "";
    waveSound.enabled = Boolean(lock.audioReady);
    pressureWave.setInteractive(true);
    return 1;
  }
  if (reducedMotion.matches) return 0;
  if (card) return .56 + .44*(.8*typedCharacters/cardLength + .2*card.visibleHeight/card.height);
  const text = loadingCopy[lock.loadingIndex];
  if (!text) return .56;
  const phase = lock.erasing ? 1 : lock.textLength/text.length;
  return .56 * (lock.loadingIndex-1+phase)/(loadingCopy.length-1);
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
    if (!document.hidden && !lock.cameraMoving) {
      paintStudyStars(now);
      if (lock.wavesVisible) {
        pressureWave.paintFrame(now,updateWaveReveal());
        updateFrequency();
      }
      paintView();
    }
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
  if (lock || down.size) frame = requestAnimationFrame(tick);
}

document.addEventListener("visibilitychange",() => {
  if (document.hidden) waveSound.silence();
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
  const home = {x:scene.width/2,y:scene.height/2,zoom:1};
  const {bounds} = projectedGen(home);
  Object.assign(camera,{x:bounds.x+85,y:bounds.y-85,zoom:1.58});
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
