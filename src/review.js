/** Year in Review: addresses, season and the downloadable card. */

const PATH = /^\/review\/(\d{4})\/?$/;

export const reviewPath = (year) => `/review/${year}`;

export function reviewYearFromPath(pathname = window.location.pathname) {
  const match = PATH.exec(pathname);
  return match ? Number(match[1]) : null;
}

/** The year worth promoting: this one in December, last one through January. */
export function seasonalReviewYear(now = new Date()) {
  if (now.getMonth() === 11) return now.getFullYear();
  if (now.getMonth() === 0) return now.getFullYear() - 1;
  return null;
}

const loadImage = (src) => new Promise((resolve) => {
  if (!src) { resolve(null); return; }
  const img = new Image();
  // Without this the canvas is tainted and cannot be exported.
  img.crossOrigin = 'anonymous';
  img.onload = () => resolve(img);
  img.onerror = () => resolve(null);
  img.src = src;
});

function fitText(ctx, text, width) {
  if (ctx.measureText(text).width <= width) return text;
  let cut = text;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > width) cut = cut.slice(0, -1);
  return `${cut.trimEnd()}…`;
}

/** Draws the summary as a 1080x1350 PNG and hands it to the browser to save. */
export async function downloadReviewCard(review) {
  const W = 1080;
  const H = 1350;
  const M = 72;
  const INK = '#111014';
  const face = (size, weight = 800) => `${weight} ${size}px "Barlow Condensed", "Arial Narrow", sans-serif`;

  await Promise.all([document.fonts?.load(face(40)), document.fonts?.load(face(40, 600))]).catch(() => {});
  const art = await loadImage(review.topArtists[0]?.image);

  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#ffdf3d';
  ctx.fillRect(0, 0, W, H);

  if (art) {
    const size = 470;
    ctx.save();
    ctx.globalCompositeOperation = 'multiply';
    ctx.filter = 'grayscale(1) contrast(1.35)';
    ctx.drawImage(art, W - size, 0, size, size);
    ctx.restore();
  }

  ctx.fillStyle = INK;
  ctx.textBaseline = 'alphabetic';
  ctx.font = face(300);
  ctx.fillText(String(review.year), M - 10, 292);
  ctx.font = face(46, 600);
  ctx.fillText(`${review.total.toLocaleString()} plays`, M, 372);
  ctx.fillText(`${Math.round(review.minutes / 60).toLocaleString()} hours`, M, 424);

  const column = (title, rows, x, width) => {
    ctx.fillRect(x, 520, width, 6);
    ctx.font = face(44);
    ctx.fillText(title, x, 584);
    rows.forEach((row, i) => {
      const y = 660 + i * 106;
      ctx.font = face(46);
      ctx.fillText(fitText(ctx, row.name, width), x, y);
      ctx.font = face(32, 600);
      ctx.fillText(fitText(ctx, row.detail, width), x, y + 38);
    });
  };
  const colW = (W - M * 2 - 48) / 2;
  column('Artists', review.topArtists.map((a) => ({ name: a.name, detail: `${a.plays.toLocaleString()} plays` })), M, colW);
  column('Songs', review.topTracks.map((t) => ({ name: t.name, detail: t.artist })), M + colW + 48, colW);

  ctx.fillRect(M, 1218, W - M * 2, 6);
  ctx.font = face(40);
  ctx.fillText(`audio.sardistic.com${reviewPath(review.year)}`, M, 1284);

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Could not draw the card');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `sardistic-fm-${review.year}.png`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
