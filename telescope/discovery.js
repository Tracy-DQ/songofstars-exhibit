"use strict";

const discoveryTargets = {
  // Single-object coverage comes from the approved frames; zoom is for multi-object aiming.
  vela: {name:"船帆座脉冲星（PSR B0833-45）", coverage:.099, zoom:1.75},
  gen: {name:"Gen*", coverage:.060, zoom:2.05},
  perseus: {name:"英仙座星系团中心星系（NGC 1275）", coverage:.100, zoom:2.55},
};
const minimumVisible = 1 / 3;
const almostComplete = .9;
const enterPrompt = "按空格进入深度考察";
const fieldPrompt = "按下空格可探索该区域声音";

function frameBand(x, frame) {
  if (frame.radiusX <= 0 || frame.radiusY <= 0) return [0, frame.height];
  const corner = Math.max(0, frame.radiusX - x, x - (frame.width - frame.radiusX));
  const top = frame.radiusY * (1 - Math.sqrt(Math.max(0, 1 - (corner / frame.radiusX) ** 2)));
  return [top, frame.height - top];
}

function visibleBody(body, pose, crop, scene, frame) {
  const sx = frame.width / (crop.width * pose.zoom);
  const sy = frame.height / (crop.height * pose.zoom);
  const left = scene.width / 2 + (crop.x - pose.x) * pose.zoom;
  const top = scene.height / 2 + (crop.y - pose.y) * pose.zoom;
  const {bounds:{x,y,halfWidth,halfHeight},contour:{columns,rows}} = body;
  const originX = (x - halfWidth - left) * sx;
  const originY = (y - halfHeight - top) * sy;
  const dx = halfWidth * 2 * sx / columns.length;
  const dy = halfHeight * 2 * sy / rows;
  let total = 0, visible = 0, meanX = 0, meanY = 0, centerX = 0, centerY = 0;

  columns.forEach((column, index) => {
    const x0 = originX + dx * index;
    for (const [first,last] of column) {
      const low = originY + first * dy;
      const high = originY + last * dy;
      const area = dx * (high - low);
      total += area;
      centerX += area * (x0 + dx / 2);
      centerY += area * (low + high) / 2;
      if (x0 >= frame.width || x0 + dx <= 0 || low >= frame.height || high <= 0) continue;
      // Subdivide each projected contour column to account for rounded corners.
      for (let n = 0; n < 3; n++) {
        const a = Math.max(0, x0 + dx * n / 3);
        const b = Math.min(frame.width, x0 + dx * (n + 1) / 3);
        if (b <= a) continue;
        const center = (a + b) / 2;
        const [upper,lower] = frameBand(center, frame);
        const from = Math.max(low, upper);
        const to = Math.min(high, lower);
        const shown = (b - a) * Math.max(0, to - from);
        visible += shown;
        meanX += shown * center;
        meanY += shown * (from + to) / 2;
      }
    }
  });

  if (!total || visible <= 0) return null;
  const visibleX = meanX / visible;
  const visibleY = meanY / visible;
  return {
    id:body.id, depth:body.depth, ratio:Math.min(1,visible / total), area:visible,
    center:[centerX / total,centerY / total],
    distance:Math.hypot((visibleX - frame.width / 2) / frame.width,
      (visibleY - frame.height / 2) / frame.height),
    sector:visibleX < frame.width * .4 ? "左前方" : visibleX > frame.width * .6 ? "右前方" : "前方",
  };
}

function discoveryState(bodies, pose, crop, scene, frame, reticle) {
  const visible = bodies.map(body => visibleBody(body,pose,crop,scene,frame)).filter(Boolean);
  if (!visible.length) return {target:"field",lines:["您已进入可交互星空",fieldPrompt]};
  const targets=visible.filter(body=>body.ratio>=minimumVisible);
  if (!targets.length) return {target:null,lines:["天体位于取景框边缘"]};
  const allComplete=targets.every(target=>target.ratio>=almostComplete);
  const largest=Math.max(...targets.map(target=>target.area));
  const rank=target=>.7*target.area/largest+.3*Math.max(0,1-target.distance*2);
  targets.sort((a,b)=>allComplete ? a.depth-b.depth :
    Math.round(b.ratio*20)-Math.round(a.ratio*20) || rank(b)-rank(a) || a.depth-b.depth);

  const lines=targets.map(target=>{
    const farther=targets.some(other=>other.sector===target.sector && other.depth<target.depth);
    return `${farther ? target.sector+"更远处" : target.sector}出现${discoveryTargets[target.id].name}`;
  });
  const hotX=frame.width/2+reticle.x, hotY=frame.height/2+reticle.y;
  const distance=target=>Math.hypot((target.center[0]-hotX)/frame.width,(target.center[1]-hotY)/frame.height);
  const aperture=frame.width*frame.height-(4-Math.PI)*frame.radiusX*frame.radiusY;
  const eligible=targets.filter(target=>{
    const rule=discoveryTargets[target.id];
    return target.area/aperture>=rule.coverage || (pose.zoom>=rule.zoom && distance(target)<=.28);
  });
  eligible.sort((a,b)=>distance(a)-distance(b) || b.area-a.area);
  const ready=eligible[0];
  lines.push(ready ? enterPrompt : targets.some(target=>pose.zoom>=discoveryTargets[target.id].zoom)
    ? "请将目标移近取景框中心，再按空格进入考察" : "将目标移近中心并放大，可进入深度考察");
  return {target:ready?.id ?? null,lines};
}

function makeDiscovery(container, announcement) {
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const segmenter = new Intl.Segmenter("zh", {granularity:"grapheme"});
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
  const typingRhythm = [38, 53, 37, 61, 43, 47];
  const rows = [];
  let previousKey = "", pendingKey = "", pendingSince = 0, readAt = -Infinity;
  let desired = [], revision = 0, running = false, idleCursor;

  function tokens(line) {
    const parts = line.split(/(空格)/);
    return parts.flatMap(part => part === "空格" ? [part] :
      Array.from(segmenter.segment(part), ({segment}) => segment));
  }

  function appendToken(element, token) {
    if (token !== "空格") {
      element.append(token);
      return;
    }
    const key = document.createElement("kbd");
    key.className = "space discovery-key";
    key.textContent = token;
    element.append(key);
  }

  function addRow(caret) {
    const row = document.createElement("div");
    row.className = caret ? "discovery-line discovery-caret" : "discovery-line";
    container.append(row);
    return row;
  }

  function waitForMore() {
    idleCursor = addRow(true);
    idleCursor.classList.add("discovery-idle");
  }

  function sharedPrefixLength() {
    let count = 0;
    while (count < rows.length && rows[count].line === desired[count]) count++;
    return count;
  }

  async function eraseChangedRows() {
    while (rows.length > sharedPrefixLength()) {
      const {element,chars} = rows.pop();
      element.classList.remove("discovery-caret");
      while (chars.length) {
        chars.shift();
        element.firstChild.remove();
        await pause(18);
      }
      element.remove();
    }
  }

  function appendLine(line) {
    const row = {line,element:addRow(true),chars:[],complete:false};
    rows.push(row);
    return row;
  }

  async function write(lines, token) {
    for (const [index,line] of lines.entries()) {
      if (token !== revision) return;
      if (rows[index]?.complete) continue;
      const isNew = !rows[index];
      const row = rows[index] ?? appendLine(line);
      const {element,chars} = row;
      if (isNew && index) await pause(430);
      const letters = tokens(line);
      let next = performance.now();

      for (let i = chars.length; i < letters.length; i++) {
        if (token !== revision) return;
        chars.push(letters[i]);
        appendToken(element, letters[i]);
        next += typingRhythm[i % typingRhythm.length];
        const remaining = next - performance.now();
        if (remaining > 0) await pause(remaining);
      }
      row.complete = true;
      element.classList.remove("discovery-caret");
    }
  }

  function showImmediately() {
    while (rows.length > sharedPrefixLength()) rows.pop().element.remove();
    desired.forEach((line,index) => {
      const row = rows[index] ?? appendLine(line);
      if (row.complete) return;
      row.chars = tokens(line);
      row.complete = true;
      row.element.replaceChildren();
      for (const token of row.chars) appendToken(row.element, token);
      row.element.classList.remove("discovery-caret");
    });
  }

  async function render() {
    running = true;
    idleCursor?.remove();
    idleCursor = undefined;
    do {
      if (reducedMotion.matches) {
        showImmediately();
        waitForMore();
        break;
      }
      await eraseChangedRows();
      const token = revision;
      await write(desired, token);
      if (token === revision) {
        waitForMore();
        break;
      }
    } while (true);
    running = false;
  }

  function publish(lines,key) {
    previousKey = key;
    desired = lines;
    revision++;
    announcement.textContent = lines.join("。");
    if (!running) void render();
  }

  return {
    observe(scene,pose,crop,frame,reticle,time,onRoute) {
      if (time - readAt < 52) return;
      readAt = time;
      const {lines,target}=discoveryState(scene.projectBodies(pose),pose,crop,scene,frame,reticle);
      onRoute(target);
      const key = lines.join("\n");
      if (key === previousKey) {
        pendingKey = "";
        return;
      }
      if (!previousKey) {
        publish(lines,key);
        return;
      }
      if (key !== pendingKey) {
        pendingKey = key;
        pendingSince = time;
      } else if (time - pendingSince >= 290) {
        publish(lines,key);
      }
    },
  };
}
