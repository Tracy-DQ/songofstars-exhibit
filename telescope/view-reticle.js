"use strict";

const reticleTravel = 1 / 12;
const viewReticleRadius = (width, height) => Math.min(46, width * .06, height * .13);

function paintViewReticle({context, width, height, target}, {x, y}) {
  context.save();
  context.beginPath();
  context.arc(width / 2 + x, height / 2 + y, target, 0, 2 * Math.PI);
  context.setLineDash([3, 3]);
  context.lineWidth = 2.5;
  context.strokeStyle = "rgba(5, 10, 17, .85)";
  context.stroke();
  context.lineWidth = 1.15;
  context.strokeStyle = "rgba(206, 219, 234, .92)";
  context.stroke();
  context.restore();
}
