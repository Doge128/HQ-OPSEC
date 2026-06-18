import { useEffect, useRef, useState } from "react";
import "./WaterfallChart.css";

const ROWS = 160;

function powerToColor(t) {
  if (t < 1 / 3) {
    const u = t / (1 / 3);
    return [0, Math.round(255 * u), 0];
  } else if (t < 2 / 3) {
    const u = (t - 1 / 3) / (1 / 3);
    return [Math.round(255 * u), 255, 0];
  }
  const u = (t - 2 / 3) / (1 / 3);
  return [255, 255 - Math.round(255 * u), 0];
}

export default function WaterfallChart({ points, minDb = -90, maxDb = -10 }) {
  const canvasRef = useRef(null);
  const [range, setRange] = useState(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !points || points.length === 0) return;
    const width = points.length;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== ROWS) canvas.height = ROWS;
    const ctx = canvas.getContext("2d");

    // Scroll existing rows down by one pixel, then paint the newest sweep at the top.
    ctx.drawImage(canvas, 0, 0, width, ROWS - 1, 0, 1, width, ROWS - 1);

    const imgData = ctx.createImageData(width, 1);
    for (let i = 0; i < width; i++) {
      const t = Math.max(0, Math.min(1, (points[i].power_db - minDb) / (maxDb - minDb)));
      const [r, g, b] = powerToColor(t);
      imgData.data[i * 4] = r;
      imgData.data[i * 4 + 1] = g;
      imgData.data[i * 4 + 2] = b;
      imgData.data[i * 4 + 3] = 255;
    }
    ctx.putImageData(imgData, 0, 0);

    setRange({ low: points[0].freq_mhz, high: points[points.length - 1].freq_mhz });
  }, [points, minDb, maxDb]);

  return (
    <div className="waterfall-wrap">
      <canvas ref={canvasRef} className="waterfall-canvas" />
      <div className="waterfall-axis">
        <span>{range ? `${range.low.toFixed(1)} MHz` : "—"}</span>
        <span className="text-dim">{minDb} to {maxDb} dBm</span>
        <span>{range ? `${range.high.toFixed(1)} MHz` : "—"}</span>
      </div>
    </div>
  );
}
