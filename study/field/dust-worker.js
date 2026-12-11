"use strict";

importScripts("outer-nebulae.js?rev=encounters","dust-raster.js?rev=smooth");

onmessage = ({data:{start,count}}) => {
  for (let frame=start;frame<count;frame++) {
    const result = rasterSkyDust(frame*2*Math.PI/count);
    postMessage(result,[result.pixels.buffer]);
  }
};
