// Icono de la extensión: el matraz de la pestaña de prueba sobre el degradado de Instagram. Refleja el paso del envío sin abrir la ventana.
function trcIcon(size, { status, step, percent, phase = 0 } = {}) {
  const canvas = new OffscreenCanvas(size, size);
  const g = canvas.getContext('2d');
  g.scale(size / 128, size / 128);

  const back = g.createLinearGradient(0, 128, 128, 0);
  const colors = {
    done: ['#15803d', '#22c55e'], error: ['#991b1b', '#ef4444'], waiting: ['#92400e', '#f59e0b'],
  }[status] || ['#feda75', '#fa7e1e', '#d62976', '#962fbf', '#4f5bd5'];
  colors.forEach((color, i) => back.addColorStop(i / (colors.length - 1), color));
  g.fillStyle = back;
  g.beginPath();
  g.roundRect(0, 0, 128, 128, 28);
  g.fill();
  g.strokeStyle = g.fillStyle = '#fff';
  g.lineCap = g.lineJoin = 'round';

  if (status === 'done' || status === 'error') {
    g.lineWidth = 17;
    g.beginPath();
    if (status === 'done') {
      g.moveTo(30, 67); g.lineTo(54, 91); g.lineTo(99, 40);
    } else {
      g.moveTo(64, 30); g.lineTo(64, 72); g.moveTo(64, 98); g.lineTo(64, 99);
    }
    g.stroke();
    return g.getImageData(0, 0, size, size);
  }

  // El mismo matraz de la pestaña (dibujado en 24 x 24); al subir, el líquido marca el porcentaje.
  const uploading = status === 'active' && step === 0;
  const level = uploading ? (percent || 0) / 100 : 0.5;
  const scale = status === 'active' && step === 1 ? 3.6 : 4.7; // hueco para el anillo
  const flask = new Path2D('M8.5 2.5h7M10 2.5v6.2L4.3 18.4A2 2 0 0 0 6 21.5h12a2 2 0 0 0 1.700-3.100L14 8.700V2.500M7.3 14h9.4');
  const body = new Path2D('M10 2.5v6.2L4.3 18.4A2 2 0 0 0 6 21.5h12a2 2 0 0 0 1.700-3.100L14 8.700V2.500Z');
  g.save();
  g.translate(64, 64);
  g.scale(scale, scale);
  g.translate(-12, -12);
  if (status === 'active') {
    g.save();
    g.clip(body);
    g.fillStyle = 'rgba(255, 255, 255, .6)';
    g.fillRect(0, 21.5 - 19 * level, 24, 19);
    g.fillStyle = '#fff';
    for (const [x, offset] of [[9.5, 0], [14.5, 0.5], [12, 0.25]]) {
      const rise = (phase / 8 + offset) % 1;
      g.beginPath();
      g.arc(x, 20 - rise * 10, 1.1, 0, Math.PI * 2);
      g.fill();
    }
    g.restore();
  }
  g.lineWidth = 2;
  g.stroke(flask);
  g.restore();

  if (status === 'active' && step === 1) { // Instagram procesando: anillo girando
    const start = (phase / 12) * Math.PI * 2;
    g.lineWidth = 10;
    g.beginPath();
    g.arc(64, 64, 56, start, start + Math.PI * 0.9);
    g.stroke();
  }
  return g.getImageData(0, 0, size, size);
}
