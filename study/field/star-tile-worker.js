"use strict";

importScripts("dust-raster.js?rev=smooth");

onmessage = ({data:{id,col,row,width,height,palette}}) => {
  const canvas = new OffscreenCanvas(width,height);
  paintDistantTile(canvas.getContext("2d"),width,height,col,row,palette);
  const tile = canvas.transferToImageBitmap();
  postMessage({id,tile},[tile]);
};
