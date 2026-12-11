"use strict";

function createOuterStars() {
  const storageKey = "songofstars-outer-star-positions";
  let saved;
  try {
    saved = new Map(JSON.parse(localStorage.getItem(storageKey) || "[]"));
  } catch {
    saved = new Map();
  }

  function move(star,point) {
    star.point = point;
    saved.set(star.id,{point,depth:star.depth,size:star.size,timbre:star.timbre});
    try {
      localStorage.setItem(storageKey,JSON.stringify([...saved]));
    } catch { /* The edit can still be used during this session. */ }
  }

  function makeStar(id,properties) {
    const next = random(hash(`shimmer:${id}`));
    return {
      id,...properties,slot:Math.floor(next()*8),phase:next()*Math.PI*2,
      speed:.65+next()*.48,amplitude:.34+next()*.23,
    };
  }

  function select(base,previous,region,fraction,width,height) {
    if (!region || fraction<=0) return [];
    const radiusX = region.radiusX*region.width;
    const radiusY = region.radiusY*region.height;
    const contains = ([x,y]) => {
      if (x<region.left || x>region.right || y<region.top || y>region.bottom) return false;
      if (radiusX===0 || radiusY===0) return true;
      const dx=Math.max(0,region.left+radiusX-x,x-region.right+radiusX)/radiusX;
      const dy=Math.max(0,region.top+radiusY-y,y-region.bottom+radiusY)/radiusY;
      return dx*dx+dy*dy<=1;
    };
    const depths = [.21,.51,.84];
    const sizes = ["large","medium"];
    const occupied = base.filter(item=>contains(item.point));
    const previousIds = new Set(previous.map(({star})=>star.id));
    const selected = [];
    const existing = new Map();

    function consider(id,properties) {
      if (existing.has(id)) return;
      const star = makeStar(id,properties);
      const point = project(...star.point,star.depth);
      if (contains(point)) existing.set(id,{star,point});
    }
    for (const [id,properties] of saved) consider(id,properties);
    for (const {star} of previous) consider(star.id,star);
    for (const [plane,depth] of depths.entries()) {
      const [left,top] = unproject(region.left,region.top,depth);
      const [right,bottom] = unproject(region.right,region.bottom,depth);
      const level = Math.max(0,Math.ceil(Math.log2(layerScale(depth))));
      const step = .105/2**level;
      for (let row=Math.floor(top/step);row<=Math.floor(bottom/step);row++) {
        for (let col=Math.floor(left/step);col<=Math.floor(right/step);col++) {
          const id = `outer:${plane}/${level}/${col}/${row}`;
          const next=random(hash(id));
          if (saved.has(id)) continue;
          consider(id,{
            point:[(col+.08+.84*next())*step,(row+.08+.84*next())*step],depth,
            size:next()<.30 ? "large" : "medium",timbre:timbres[Math.floor(next()*timbres.length)],
          });
        }
      }
    }

    const order = [...existing.values()].sort((a,b)=>{
      const priority=star => (saved.has(star.id) ? 2 : previousIds.has(star.id) ? 1 : 0);
      return priority(b.star)-priority(a.star) || hash(a.star.id)-hash(b.star.id);
    });
    function spaceFor({point},separation) {
      return occupied.every(peer=>Math.hypot((peer.point[0]-point[0])*width,(peer.point[1]-point[1])*height)>=separation);
    }
    for (const size of sizes) {
      const original = base.filter(item=>item.star.size===size && contains(item.point));
      const count = Math.round(original.length*fraction);
      if (!count) continue;
      const byTimbre = timbres.map(timbre=>original.filter(item=>item.star.timbre===timbre).length);
      // Preserve the local mix while giving each existing instrument a chance to fill a new slot.
      const remaining = apportionStars(count,byTimbre);
      const candidates=order.filter(item=>item.star.size===size);
      const added = new Set();
      for (const separation of [size==="large" ? 25 : 17,10]) {
        for (const item of candidates) {
          const kind=timbres.indexOf(item.star.timbre);
          if (!remaining[kind] || added.has(item.star.id) || !spaceFor(item,separation)) continue;
          remaining[kind]--;
          added.add(item.star.id);
          occupied.push(item);
          selected.push(item);
        }
      }
    }
    return selected;
  }

  return {select,move};
}
