"use strict";

importScripts("outer-nebulae.js?rev=encounters");

const nebulae = createOuterNebulae();

onmessage = ({data:{key,col,row,frame,quality,depth}}) => {
  const raster = nebulae.rasterTile(col,row,frame,quality,depth);
  if (!raster) {
    postMessage({key,tile:null});
    return;
  }
  const {pixels,size} = raster;
  const canvas = new OffscreenCanvas(size,size);
  canvas.getContext("2d").putImageData(new ImageData(pixels,size,size),0,0);
  const tile = canvas.transferToImageBitmap();
  postMessage({key,tile},[tile]);
};
