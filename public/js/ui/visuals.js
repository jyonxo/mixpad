// Canvas drawing: master scope/spectrum, pad thumbnails and the trim editor.

export function fitCanvas(canvas) {
  const ratio = Math.min(2, window.devicePixelRatio || 1);
  const w = Math.round(canvas.clientWidth * ratio);
  const h = Math.round(canvas.clientHeight * ratio);
  if (w && h && (canvas.width !== w || canvas.height !== h)) {
    canvas.width = w;
    canvas.height = h;
  }
  return canvas.getContext('2d');
}

/** Min/max envelope of `data`, one bar per `px` pixels. */
export function drawWave(g, data, { color, x = 0, y = 0, width, height, px = 2, reverse = false }) {
  const bars = Math.floor(width / px);
  const per = data.length / bars;
  const mid = y + height / 2;
  g.fillStyle = color;
  for (let i = 0; i < bars; i++) {
    const at = reverse ? bars - 1 - i : i;
    let peak = 0;
    const stride = Math.max(1, Math.floor(per / 40));
    for (let j = Math.floor(at * per); j < (at + 1) * per && j < data.length; j += stride) {
      peak = Math.max(peak, Math.abs(data[j]));
    }
    const h = Math.max(1, peak * height);
    g.fillRect(x + i * px, mid - h / 2, Math.max(1, px - 1), h);
  }
}

export function createScope(canvas, getAnalyser) {
  let time = null;
  let freq = null;
  return (color) => {
    const g = fitCanvas(canvas);
    const { width: w, height: h } = canvas;
    g.clearRect(0, 0, w, h);
    const analyser = getAnalyser();
    if (analyser) {
      time ??= new Uint8Array(analyser.fftSize);
      freq ??= new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteTimeDomainData(time);
      analyser.getByteFrequencyData(freq);
      const bars = 56;
      g.fillStyle = color;
      g.globalAlpha = 0.28;
      for (let i = 0; i < bars; i++) {
        // Logarithmic spread so bass doesn't get squashed into one bar.
        const bin = Math.floor(2 ** (1 + (i / bars) * 8.5));
        const v = freq[Math.min(freq.length - 1, bin)] / 255;
        g.fillRect((i * w) / bars + 1, h - v * v * h, w / bars - 2, v * v * h);
      }
      g.globalAlpha = 1;
    }
    g.strokeStyle = color;
    g.lineWidth = Math.max(1.5, h / 70);
    g.beginPath();
    const points = 512;
    for (let i = 0; i < points; i++) {
      const v = time ? (time[Math.floor((i / points) * time.length)] - 128) / 128 : 0;
      const x = (i / (points - 1)) * w;
      const y = h / 2 - v * h * 0.48;
      if (i) g.lineTo(x, y);
      else g.moveTo(x, y);
    }
    g.stroke();
  };
}

export function drawEditor(canvas, sound, color, playhead) {
  const g = fitCanvas(canvas);
  const { width: w, height: h } = canvas;
  g.clearRect(0, 0, w, h);
  if (!sound) return;
  const { start, end, reverse } = sound.settings;
  drawWave(g, sound.data, { color, width: w, height: h * 0.9, y: h * 0.05, px: 3 });
  g.fillStyle = '#090b11c8';
  g.fillRect(0, 0, start * w, h);
  g.fillRect(end * w, 0, w - end * w, h);
  g.fillStyle = '#eef0f8';
  for (const at of [start, end]) {
    const x = Math.min(w - 3, at * w);
    g.fillRect(x, 0, 3, h);
    g.fillRect(x - 6, h / 2 - 14, 15, 28);
  }
  if (playhead !== null) {
    const pos = reverse ? end - playhead * (end - start) : start + playhead * (end - start);
    g.fillStyle = '#3ddc97';
    g.fillRect(pos * w, 0, 2, h);
  }
}
