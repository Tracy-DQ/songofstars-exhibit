"use strict";

const telescope = document.querySelector(".telescope");
const peripheral = telescope.querySelector(".peripheral-sky");
const mapSky = telescope.querySelector(".map-sky");
const view = telescope.querySelector(".view");
const status = telescope.querySelector(".load-status");
const sourceFrame = document.querySelector(".scene-source");
const outline = "rgba(213, 220, 231, .85)";
const cell = 5;
const discovery = makeDiscovery(
  telescope.querySelector(".discovery"),
  telescope.querySelector(".discovery-status")
);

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
let lastSky = -Infinity;
let lastMapKey = "";
let lastPeripheral = -Infinity;
let lastMapPaint = -Infinity;

function setupSkySurfaces(main,map) {
  const width = telescope.clientWidth;
  const height = telescope.clientHeight;
  const scale = Math.min(window.devicePixelRatio || 1, 1.5);
  liveSheet.width = Math.max(1, Math.round(main.width * scale));
  liveSheet.height = Math.max(1, Math.round(main.height * scale));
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
  lastSky = -Infinity;
  lastMapKey = "";
  lastPeripheral = lastMapPaint = -Infinity;
  return {left,top,width,height};
}

function paintPeripheral(crop) {
  const {main, sheet} = layout;
  const scaleX = crop.width / main.width;
  const scaleY = crop.height / main.height;
  const region = {
    x: crop.x - sheet.left * scaleX,
    y: crop.y - sheet.top * scaleY,
    width: sheet.width * scaleX,
    height: sheet.height * scaleY,
  };
  const context = peripheral.getContext("2d", {willReadFrequently:true});
  const columns = peripheral.width;
  const rows = peripheral.height;
  scene.render(peripheral,camera,region,false);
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

const directions = new Map([
  ["ArrowUp", [0, -1]], ["ArrowDown", [0, 1]],
  ["ArrowLeft", [-1, 0]], ["ArrowRight", [1, 0]],
]);
const down = new Set();
const movementDelay = 105;
const inputQueue = [];
const reticle = {x: 0, y: 0};
const velocity = {x: 0, y: 0};
const camera = {x: 0, y: 0, zoom: 1};
const mapCenter = {x: 0, y: 0};
let desired = [0, 0];
let delayed = [0, 0];
let heldSince = 0;
let lastFrame = 0;
let request = 0;
let layout;
let homeFlight;

function centered(x, y, width, height) {
  return {x: x - width / 2, y: y - height / 2, width, height};
}

function cameraView() {
  const {homeCrop} = layout;
  return centered(camera.x, camera.y, homeCrop.width / camera.zoom, homeCrop.height / camera.zoom);
}

function overviewFor(crop) {
  const {map} = layout;
  const scale = Math.max(1, crop.width * 1.08 / map.home.width, crop.height * 1.08 / map.home.height);
  const width = map.home.width * scale;
  const height = map.home.height * scale;
  const marginX = Math.min(width * .01, (width - crop.width) / 2);
  const marginY = Math.min(height * .01, (height - crop.height) / 2);
  const minX = crop.x + crop.width - width / 2 + marginX;
  const maxX = crop.x + width / 2 - marginX;
  const minY = crop.y + crop.height - height / 2 + marginY;
  const maxY = crop.y + height / 2 - marginY;
  mapCenter.x = Math.min(maxX, Math.max(minX, mapCenter.x));
  mapCenter.y = Math.min(maxY, Math.max(minY, mapCenter.y));
  return centered(mapCenter.x, mapCenter.y, width, height);
}

function draw(time) {
  const {main, map} = layout;
  const crop = cameraView();
  const overview = overviewFor(crop);
  discovery.observe(scene, camera, crop, main, reticle, time, offerStudy);
  const cameraKey = [camera.x, camera.y, camera.zoom, overview.x, overview.y, overview.width, scene.mapSkyVersion].join("/");
  if (time - lastSky >= 31) {
    scene.setFieldViewport(camera,crop,main);
    scene.render(liveSheet,camera,crop,true);
    lastSky = time;
  }
  if (time-lastPeripheral>=110) {
    paintPeripheral(crop);
    lastPeripheral=time;
  }
  const primary = main.context;

  primary.clearRect(0, 0, main.width, main.height);
  primary.save();
  primary.clip(main.frame.path);
  primary.drawImage(liveSheet,0,0,main.width,main.height);
  primary.restore();
  primary.fillStyle = outline;
  primary.fill(main.frame.rim);
  paintViewReticle(main, reticle);

  showViewMagnification(camera.zoom);
  if (cameraKey === lastMapKey || time-lastMapPaint<84) return;
  lastMapPaint=time;
  lastMapKey = cameraKey;
  scene.render(steadyMap, camera, overview, false);
  const chart = map.context;
  chart.clearRect(0, 0, map.width, map.height);
  chart.save();
  chart.clip(map.frame.path);
  paintStarMap(chart, steadyMap, map.width, map.height);
  chart.fillStyle = "rgba(9, 12, 16, .13)";
  chart.fillRect(0, 0, map.width, map.height);
  const scale = map.width / overview.width;
  const x = (crop.x - overview.x) * scale;
  const y = (crop.y - overview.y) * scale;
  const width = crop.width * scale;
  const height = crop.height * scale;
  chart.translate(x, y);
  chart.beginPath();
  chart.roundRect(0, 0, width, height, [{
    x: main.radiusX * width / main.width,
    y: main.radiusY * height / main.height,
  }]);
  chart.strokeStyle = "rgba(185, 199, 217, .86)";
  chart.stroke();
  chart.fillStyle = "rgba(186, 201, 222, .7)";
  chart.fillRect(Math.round(width / 2) - 4, Math.round(height / 2), 9, 1);
  chart.fillRect(Math.round(width / 2), Math.round(height / 2) - 4, 1, 9);
  chart.restore();
  chart.fillStyle = outline;
  chart.fill(map.frame.rim);
}

function updateLayout() {
  const main = makeSurface(view);
  const map = makeSurface(mapSky);
  main.radiusX = 0;
  main.radiusY = 0;
  main.frame = roundedPixels(main.width, main.height, main.radiusX, main.radiusY);
  main.target = viewReticleRadius(main.width, main.height);
  map.frame = roundedPixels(map.width, map.height, 9, 9);
  map.home = cover(scene.width, scene.height, map.width / map.height);
  const reference = cover(scene.width, scene.height, 276 / 178);
  const homeCrop = cover(Math.min(map.home.width, reference.width) * .98,
    Math.min(map.home.height, reference.height) * .98, main.width / main.height);
  layout = {main, map, homeCrop, sheet:setupSkySurfaces(main,map)};
  clampReticle();
  schedule();
}

function clampReticle() {
  const limit = layout.main.width * reticleTravel;
  const distance = Math.hypot(reticle.x, reticle.y);
  if (distance > limit) {
    reticle.x *= limit / distance;
    reticle.y *= limit / distance;
  }
}

function schedule() {
  if (layout && !request && !studyEntry) request = requestAnimationFrame(animate);
}

function animate(time) {
  request = 0;
  if (studyEntry) return;
  const dt = lastFrame ? Math.min(40, time - lastFrame) : 16;
  lastFrame = time;
  if (homeFlight) {
    advanceHomeFlight(time);
    draw(time);
    schedule();
    return;
  }
  while (inputQueue.length && inputQueue[0].at <= time) delayed = inputQueue.shift().direction;

  const limit = layout.main.width * reticleTravel;
  const resistanceTime = time - heldSince - 310;
  const resistance = resistanceTime > 0
    ? Math.min(1, resistanceTime / 110) * 1.7 * (.5 - .5 * Math.cos(resistanceTime * .033))
    : 0;
  const goal = limit - resistance;
  const reticleEase = 1 - Math.exp(-dt / 64);
  reticle.x += (desired[0] * goal - reticle.x) * reticleEase;
  reticle.y += (desired[1] * goal - reticle.y) * reticleEase;
  clampReticle();

  const movementEase = 1 - Math.exp(-dt / 78);
  const speed = 280;
  velocity.x += (delayed[0] * speed - velocity.x) * movementEase;
  velocity.y += (delayed[1] * speed - velocity.y) * movementEase;
  const coasting = Math.hypot(velocity.x, velocity.y) > .6;
  if (coasting) {
    const units = cameraView().width / layout.main.width;
    camera.x += velocity.x * units * dt / 1000;
    camera.y += velocity.y * units * dt / 1000;
  } else {
    velocity.x = 0;
    velocity.y = 0;
  }

  const returning = Math.hypot(reticle.x, reticle.y) > .15;
  if (!returning && !desired[0] && !desired[1]) reticle.x = reticle.y = 0;
  draw(time);
  schedule();
}

function readButtons() {
  let x = 0, y = 0;
  for (const key of down) {
    const direction = directions.get(key);
    x += direction[0];
    y += direction[1];
  }
  const length = Math.hypot(x, y) || 1;
  const direction = [x / length, y / length];
  if (direction[0] === desired[0] && direction[1] === desired[1]) return;
  heldSince = performance.now();
  desired = direction;
  inputQueue.push({at: heldSince + movementDelay, direction});
  schedule();
}

window.addEventListener("keydown", event => {
  if (!layout || event.altKey || event.metaKey || event.ctrlKey) return;
  if (event.key === "Escape" && !event.repeat) {
    event.preventDefault();
    handleEscape();
    return;
  }
  if (event.code === "Space" && !event.repeat && !event.target.closest?.("button") && !studyEntry) {
    event.preventDefault();
    enterFromExploration();
    return;
  }
  if (studyEntry || !directions.has(event.key)) return;
  event.preventDefault();
  homeFlight=undefined;
  if (down.has(event.key)) return;
  down.add(event.key);
  readButtons();
});

window.addEventListener("keyup", event => {
  if (!down.delete(event.key)) return;
  event.preventDefault();
  readButtons();
});

window.addEventListener("blur", () => {
  down.clear();
  readButtons();
});

view.addEventListener("wheel", event => {
  if (!layout || studyEntry) return;
  event.preventDefault();
  homeFlight=undefined;
  const bounds = view.getBoundingClientRect();
  const x = (event.clientX - bounds.left) / bounds.width - .5;
  const y = (event.clientY - bounds.top) / bounds.height - .5;
  const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? bounds.height : 1;
  const delta = Math.min(500, Math.max(-500, event.deltaY * unit));
  const before = cameraView();
  const maxZoom = Math.max(camera.zoom, scene.maxZoom(
    camera, camera.x + x * before.width, camera.y + y * before.height
  ));
  camera.zoom = Math.max(.75, Math.min(maxZoom, camera.zoom * Math.exp(-delta * (event.ctrlKey ? .009 : .0025))));
  const after = cameraView();
  camera.x += x * (before.width - after.width);
  camera.y += y * (before.height - after.height);
  schedule();
}, {passive: false});

const studyPages = {
  vela:"study/vela/",
  perseus:"study/perseus/",
  gen:"study/gen/",
  field:"study/field/",
};
const confirmStudy=document.querySelector(".confirm-study");
const journeyStatus=document.querySelector(".journey-status");
let preparedStudy, studyEntry, routeToken=0, offered=null;

function prepareStudy(target) {
  if (preparedStudy?.target===target) return preparedStudy;
  preparedStudy?.frame.remove();
  const frame=document.createElement("iframe");
  frame.className="study-frame";
  frame.title="深度考察";
  frame.inert=true;
  frame.src=studyPages[target]+"?linked=1&v=p1-fast-20261211";
  document.body.append(frame);
  return preparedStudy={frame,target};
}

function offerStudy(target) {
  if (offered===target) return;
  offered=target;
  confirmStudy.disabled=!target;
  const token=++routeToken;
  if (!target) return;
  setTimeout(()=>{
    if (routeToken===token && !studyEntry) prepareStudy(target);
  },250);
}

const escapeButton = document.querySelector(".journey-escape");
const escapeLabel = escapeButton.querySelector("span");
const escapeMotion = matchMedia("(prefers-reduced-motion: reduce)");
const freeEscapeLabel = "回到初始视角";
const studyEscapeLabel = "返回";
let escapeTransition = 0;

async function updateEscapeLabel(inStudy) {
  const transition = ++escapeTransition;
  const text = inStudy ? studyEscapeLabel : freeEscapeLabel;
  escapeButton.setAttribute("aria-label",`Esc ${text}`);
  delete escapeLabel.dataset.phase;
  if (escapeLabel.textContent === text || escapeMotion.matches) {
    escapeLabel.textContent = text;
    return;
  }

  const previous = [...escapeLabel.textContent];
  escapeLabel.dataset.phase = "erase";
  for (let removed = 1; removed <= previous.length; removed++) {
    await new Promise(resolve => setTimeout(resolve,54));
    if (transition !== escapeTransition) return;
    escapeLabel.textContent = previous.slice(removed).join("");
  }
  escapeLabel.dataset.phase = "pause";
  await new Promise(resolve => setTimeout(resolve,180));
  if (transition !== escapeTransition) return;

  escapeLabel.dataset.phase = "type";
  for (let typed = 1; typed <= text.length; typed++) {
    await new Promise(resolve => setTimeout(resolve,105));
    if (transition !== escapeTransition) return;
    escapeLabel.textContent = text.slice(0,typed);
  }
  delete escapeLabel.dataset.phase;
}

function advanceHomeFlight(time) {
  const {from,mapFrom,to,started,duration}=homeFlight;
  const progress=Math.min(1,Math.max(0,(time-started)/duration));
  const eased=progress*progress*(3-2*progress);
  camera.x=from.x+(to.x-from.x)*eased;
  camera.y=from.y+(to.y-from.y)*eased;
  camera.zoom=Math.exp(Math.log(from.zoom)*(1-eased)+Math.log(to.zoom)*eased);
  mapCenter.x=mapFrom.x+(to.x-mapFrom.x)*eased;
  mapCenter.y=mapFrom.y+(to.y-mapFrom.y)*eased;
  if (progress!==1) return;
  Object.assign(camera,to);
  mapCenter.x=to.x;
  mapCenter.y=to.y;
  lastSky=lastPeripheral=lastMapPaint=-Infinity;
  lastMapKey="";
  homeFlight=undefined;
}

function handleEscape() {
  if (!layout) return;
  if (studyEntry?.open) {
    studyEntry.frame.contentWindow.linkedStudy.exit();
    return;
  }
  if (studyEntry) {
    returnToExploration();
    return;
  }

  down.clear();
  inputQueue.length = 0;
  delayed = desired = [0,0];
  velocity.x = velocity.y = 0;
  reticle.x = reticle.y = 0;
  if (homeFlight) return;
  const to={x:scene.width/2,y:scene.height/2,zoom:1};
  const travel=Math.hypot(camera.x-to.x,camera.y-to.y)/layout.homeCrop.width;
  const zoomTravel=Math.abs(Math.log(camera.zoom));
  if (escapeMotion.matches || (travel<.001 && zoomTravel<.001)) {
    Object.assign(camera,to);
    mapCenter.x=to.x;
    mapCenter.y=to.y;
    lastSky=lastPeripheral=lastMapPaint=-Infinity;
    lastMapKey="";
    draw(performance.now());
  } else {
    const duration=Math.min(3600,850+Math.sqrt(travel)*610+zoomTravel*220);
    homeFlight={from:{...camera},mapFrom:{...mapCenter},to,started:performance.now(),duration};
  }
  schedule();
}

function showStudy(entry,bridge) {
  if (studyEntry!==entry) return;
  const {frame}=entry;
  frame.inert=false;
  frame.classList.add("active");
  journeyStatus.hidden=true;
  telescope.inert=true;
  entry.open=true;
  const started=bridge.start(entry.pose,(exitPose)=>returnToExploration(undefined,exitPose));
  if (started) updateEscapeLabel(true);
  else returnToExploration("当前取景无法进入深度考察");
}

function enterFromExploration() {
  if (!layout || studyEntry) return;
  const {target}=discoveryState(scene.projectBodies(camera),camera,cameraView(),scene,layout.main,reticle);
  if (!target) return;
  homeFlight=undefined;
  down.clear();
  inputQueue.length=0;
  delayed=desired=[0,0];
  velocity.x=velocity.y=0;
  reticle.x=reticle.y=0;
  const record=prepareStudy(target);
  const entry={...record,pose:{...camera},open:false};
  studyEntry=entry;
  const bridge=entry.frame.contentWindow?.linkedStudy;
  if (bridge?.ready) {
    showStudy(entry,bridge);
    return;
  }
  journeyStatus.textContent="正在载入深度考察";
  journeyStatus.hidden=false;
  const started=performance.now();
  function waitForStudy() {
    if (studyEntry!==entry) return;
    const next=entry.frame.contentWindow?.linkedStudy;
    if (next?.ready) showStudy(entry,next);
    else if (performance.now()-started<18000) setTimeout(waitForStudy,50);
    else {
      entry.frame.remove();
      preparedStudy=null;
      returnToExploration("深度考察暂未载入，请按空格重试");
    }
  }
  waitForStudy();
}

function returnToExploration(error,exitPose) {
  if (!studyEntry) return;
  const {frame,pose:destination}=studyEntry;
  if(exitPose && !escapeMotion.matches){
    Object.assign(camera,exitPose);
    homeFlight={from:{...camera},mapFrom:{...mapCenter},to:destination,started:performance.now(),duration:1800};
  } else {
    Object.assign(camera,destination);
  }
  studyEntry=null;
  frame.classList.remove("active");
  frame.inert=true;
  telescope.inert=false;
  updateEscapeLabel(false);
  journeyStatus.textContent=error ?? "";
  journeyStatus.hidden=!error;
  view.focus({preventScroll:true});
  lastFrame=0;
  lastSky=-Infinity;
  lastPeripheral=lastMapPaint=-Infinity;
  lastMapKey="";
  schedule();
}

confirmStudy.addEventListener("click",enterFromExploration);
escapeButton.addEventListener("click",handleEscape);

connectScene().then(renderer => {
  scene = renderer;
  window.linkedFieldScene = renderer;
  camera.x = mapCenter.x = scene.width / 2;
  camera.y = mapCenter.y = scene.height / 2;
  const views = {
    outer:[1.49,.57,1.35],
    gap:[2.09,.49,1.35],
    arc:[2.91,.73,1.35],
    "arc-close":[2.91,.73,3],
    depth:[3.74,.72,1.56],
    complex:[5.44,.70,1.40],
    "depth-close":[3.74,.72,2.85],
  };
  const preset = new URLSearchParams(location.search).get("view");
  if (Object.hasOwn(views,preset)) {
    const [x,y,zoom] = views[preset];
    camera.x = mapCenter.x = scene.width*x;
    camera.y = mapCenter.y = scene.height*y;
    camera.zoom = zoom;
  }
  updateLayout();
  status.hidden = true;
  const observer = new ResizeObserver(updateLayout);
  observer.observe(telescope);
  observer.observe(view);
  observer.observe(mapSky);
}).catch(error => {
  sourceFrame.remove();
  status.textContent = `${error.message}。请通过本地网页预览地址打开。`;
});
