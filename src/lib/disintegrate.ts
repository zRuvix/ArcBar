/**
 * Break an element's icon into pixels that drift off and fade: the bar's
 * End task effect. The icon is sampled in small blocks; each block becomes a
 * particle that lifts away up and to the side, the left edge going first so
 * the icon crumbles across. Drawn on a canvas laid over the whole window, so
 * the dust can leave the tile. Resolves when the last particle is gone.
 */

type Particle = {
  x: number;
  y: number;
  dx: number;
  dy: number;
  spin: number;
  size: number;
  color: string;
  delay: number;
  life: number;
};

/** Block size in CSS pixels: small enough to read as pixels, few enough to stay smooth. */
const BLOCK = 2.5;

export function disintegrate(source: HTMLImageElement | null): Promise<void> {
  if (!source || !source.complete || !source.naturalWidth) return Promise.resolve();
  const dpr = window.devicePixelRatio || 1;
  const box = source.getBoundingClientRect();
  if (!box.width || !box.height) return Promise.resolve();

  // Read the icon's pixels at its on-screen size.
  const sample = document.createElement("canvas");
  sample.width = Math.max(1, Math.round(box.width));
  sample.height = Math.max(1, Math.round(box.height));
  const sctx = sample.getContext("2d", { willReadFrequently: true });
  if (!sctx) return Promise.resolve();
  sctx.drawImage(source, 0, 0, sample.width, sample.height);
  let data: Uint8ClampedArray;
  try {
    data = sctx.getImageData(0, 0, sample.width, sample.height).data;
  } catch {
    return Promise.resolve(); // an image we may not read
  }

  const particles: Particle[] = [];
  for (let y = 0; y < sample.height; y += BLOCK) {
    for (let x = 0; x < sample.width; x += BLOCK) {
      const i = (Math.floor(y + BLOCK / 2) * sample.width + Math.floor(x + BLOCK / 2)) * 4;
      const a = data[i + 3];
      if (a === undefined || a < 40) continue;
      const along = x / sample.width; // 0 at the left edge
      particles.push({
        x: box.left + x,
        y: box.top + y,
        // Lift up and away to the right, a little scattered.
        dx: 14 + Math.random() * 34,
        dy: -(8 + Math.random() * 26) + (Math.random() - 0.5) * 8,
        spin: (Math.random() - 0.5) * 2,
        size: BLOCK * (0.8 + Math.random() * 0.5),
        color: `rgba(${data[i]},${data[i + 1]},${data[i + 2]},${a / 255})`,
        // The crumble sweeps across from the left.
        delay: along * 320 + Math.random() * 140,
        life: 520 + Math.random() * 380,
      });
    }
  }
  if (!particles.length) return Promise.resolve();

  const canvas = document.createElement("canvas");
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
  Object.assign(canvas.style, {
    position: "fixed",
    inset: "0",
    width: `${window.innerWidth}px`,
    height: `${window.innerHeight}px`,
    pointerEvents: "none",
    zIndex: "50",
  });
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    canvas.remove();
    return Promise.resolve();
  }
  ctx.scale(dpr, dpr);

  const total = Math.max(...particles.map((p) => p.delay + p.life));
  const start = performance.now();
  return new Promise((resolve) => {
    const frame = (now: number) => {
      const t = now - start;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (const p of particles) {
        const k = Math.min(1, Math.max(0, (t - p.delay) / p.life));
        if (k >= 1) continue;
        const ease = 1 - Math.pow(1 - k, 3); // fast start, slow drift
        const s = p.size * (1 - k * 0.6);
        ctx.globalAlpha = 1 - k;
        ctx.fillStyle = p.color;
        ctx.save();
        ctx.translate(p.x + p.dx * ease + s / 2, p.y + p.dy * ease + s / 2);
        ctx.rotate(p.spin * ease);
        ctx.fillRect(-s / 2, -s / 2, s, s);
        ctx.restore();
      }
      if (t < total) requestAnimationFrame(frame);
      else {
        canvas.remove();
        resolve();
      }
    };
    requestAnimationFrame(frame);
  });
}
