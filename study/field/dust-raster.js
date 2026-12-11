"use strict";

function dustRandom(seed) {
  return () => {
    seed ^= seed << 13;
    seed ^= seed >>> 17;
    seed ^= seed << 5;
    return (seed >>> 0) / 4294967296;
  };
}

function noiseGrid(columns, rows, seed) {
  const next = dustRandom(seed);
  const values = Float32Array.from({length: (columns + 1) * (rows + 1)}, next);
  return (x, y) => {
    const gx = x * columns;
    const gy = y * rows;
    const col = Math.floor(gx);
    const row = Math.floor(gy);
    const ease = t => t * t * (3 - 2 * t);
    const u = ease(gx - col);
    const v = ease(gy - row);
    const offset = row * (columns + 1) + col;
    const top = values[offset] * (1 - u) + values[offset + 1] * u;
    const bottom = values[offset + columns + 1] * (1 - u) + values[offset + columns + 2] * u;
    return top * (1 - v) + bottom * v;
  };
}

const dust = [
  [.18,.47,.24,.072,-.3,[107,31,54]], [.58,.37,.25,.09,.69,[53,45,105]],
  [.51,.25,.14,.044,-.9,[95,22,48]], [.67,.68,.27,.07,-.75,[91,31,57]],
  [.49,.77,.25,.055,-.95,[55,55,98]], [.36,.68,.21,.045,.62,[44,49,89]],
  [.76,.37,.16,.13,-.45,[61,28,91]], [.74,.57,.16,.028,-.75,[123,30,56]],
  [.47,.83,.14,.05,-.67,[84,29,48]],
].map(([x,y,sx,sy,angle,color]) => ({x,y,sx,sy,cos:Math.cos(angle),sin:Math.sin(angle),color}));

function rasterSkyDust(phase) {
  const width = 725;
  const height = 542;
  const pixels = new Uint8ClampedArray(width*height*4);
  const broad = noiseGrid(11, 9, 9217);
  const mid = noiseGrid(30, 23, 16129);
  const fine = noiseGrid(95, 71, 128933);
  const grain = dustRandom(717321);
  const {travel,bend} = skyDustMotion(phase,0);
  const shapes = dust.map((cloud,i)=>({...cloud,i,...skyDustMotion(phase,i*2.4)}));
  const sample = (noise, x, y) => noise(Math.max(0, Math.min(.99999, x)), Math.max(0, Math.min(.99999, y)));
  for (let row = 0; row < height; row++) {
    for (let column = 0; column < width; column++) {
      const x = column / width;
      const y = row / height;
      const offset = (row * width + column) * 4;
      const broadValue = broad(x,y);
      // Move the internal texture across the mostly anchored cloud envelope.
      const flowX = travel * .034 * Math.sin(y * 14 + x * 8) + bend * .022 * Math.cos(y * 17);
      const flowY = travel * .025 * Math.cos(x * 14 - y * 6) + bend * .017 * Math.sin(x * 21);
      const midValue = sample(mid, x + flowX, y + flowY);
      const fineValue = sample(fine, x + flowX, y + flowY);
      const textureValue = .50 * broadValue + .31 * midValue + .19 * fineValue;
      const grainValue = grain() * 2.4;
      const rgb = [3 + grainValue, 5 + grainValue, 10 + grainValue];
      for (const cloud of shapes) {
        const {i} = cloud;
        const dx = x - cloud.x;
        const dy = y - cloud.y;
        const along = (dx * cloud.cos + dy * cloud.sin) / cloud.sx;
        const localBreadth = Math.max(.52, cloud.breadth + cloud.taper * Math.sin(along * 2.8));
        const across = (dy * cloud.cos - dx * cloud.sin + (broadValue - .5) * .12) / (cloud.sy * localBreadth);
        // The ridgeline stays anchored. Off-axis wisps curl in opposite directions.
        const curl = (.62 * travel * Math.sin(along * 3.9 + i * 1.38) +
          .36 * bend * Math.cos(along * 3.3 + i)) * Math.min(1, Math.abs(across) + .14);
        const drift = .23 * bend * Math.sin(across * 2.7 + i);
        const mottling = .17 * Math.sin(phase + along * 4 + i * .7) * bend * (midValue - fineValue);
        const u = along / cloud.length + drift;
        const v = across + curl;
        const density = Math.exp(-2 * u * u - 2 * v * v) *
          Math.max(0, textureValue + mottling - .21) ** 1.45 * 2.6;
        for (let channel = 0; channel < 3; channel++) rgb[channel] += cloud.color[channel] * density;
      }
      pixels[offset] = rgb[0];
      pixels[offset+1] = rgb[1];
      pixels[offset+2] = rgb[2];
      pixels[offset+3] = 255;
    }
  }
  return {pixels,width,height};
}


function paintDistantTile(context,width,height,col,row,palette) {
  let seed = 2166136261;
  for (const character of `distant:${col}/${row}`) {
    seed=Math.imul(seed^character.charCodeAt(0),16777619);
  }
  const next = dustRandom(seed);
  const circle = Math.PI*2;
  for (let i=0;i<10600;i++) {
    const x=next()*width,y=next()*height;
    const bright=next();
    const radius=.32+bright**5*1.4;
    const rgb=palette[Math.floor(next()*palette.length)];
    if (bright>.98) {
      const spread=radius*4;
      const light=context.createRadialGradient(x,y,0,x,y,spread);
      light.addColorStop(0,`rgba(${rgb},.22)`);
      light.addColorStop(.18,`rgba(${rgb},${.22*.45})`);
      light.addColorStop(.58,`rgba(${rgb},${.22*.095})`);
      light.addColorStop(1,`rgba(${rgb},0)`);
      context.fillStyle=light;
      context.fillRect(x-spread,y-spread,spread*2,spread*2);
    }
    context.fillStyle=`rgba(${rgb},${.13+bright**2*.61})`;
    context.beginPath();
    context.arc(x,y,radius,0,circle);
    context.fill();
  }
}
