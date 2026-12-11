"use strict";

function paintStarMap(chart, source, width, height) {
  chart.fillStyle = "#080f16";
  chart.fillRect(0, 0, width, height);
  chart.strokeStyle = "rgba(130, 170, 185, .16)";
  chart.lineWidth = 1;
  chart.beginPath();
  for (let column = 1; column < 6; column++) {
    const x = column * width / 6;
    chart.moveTo(x, 0);
    chart.lineTo(x, height);
  }
  for (let row = 1; row < 4; row++) {
    const y = row * height / 4;
    chart.moveTo(0, y);
    chart.lineTo(width, y);
  }
  chart.stroke();
  const {width: sourceWidth, height: sourceHeight} = source;
  const {data} = source.getContext("2d").getImageData(0, 0, sourceWidth, sourceHeight);
  chart.fillStyle = "#9abac5";
  for (let y = 2; y < sourceHeight; y += 5) {
    for (let x = 2; x < sourceWidth; x += 5) {
      const offset = (y * sourceWidth + x) * 4;
      const light = (data[offset] + data[offset + 1] + data[offset + 2]) / 3;
      if (light > 105) {
        const size = light > 190 ? 2 : 1;
        chart.fillRect(x * width / sourceWidth, y * height / sourceHeight, size, size);
      }
    }
  }
}

function showViewMagnification(zoom) {
  const readout = document.querySelector(".instrument-readout");
  readout.textContent = `视野倍率 ${zoom.toFixed(2)}×`;
}
