import { calculateCapacities, gaussianWeights } from './gaussian.js';

// Profile paths in the database are relative to the application root.
const appRoot = new URL('../../', import.meta.url);
const imageCache = new Map();
const clamp = (n, min, max) => Math.max(min, Math.min(max, n));

export function resolveProfileImage(path) {
  if (!path) return null;
  try {
    const url = new URL(path, appRoot);
    return ['http:', 'https:', 'file:', 'data:', 'blob:'].includes(url.protocol) ? url.href : null;
  } catch { return null; }
}

function loadImage(path) {
  const url = resolveProfileImage(path);
  if (!url) return Promise.resolve(null);
  if (imageCache.has(url)) return imageCache.get(url);
  const task = new Promise(resolve => {
    const image = new Image();
    let done = false;
    const finish = value => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      image.onload = image.onerror = null;
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), 15000);
    image.crossOrigin = 'anonymous';
    image.onload = async () => {
      try {
        if (image.decode) await image.decode();
        if (!image.naturalWidth || !image.naturalHeight) return finish(null);
        // A single unreadable image must never taint the whole export.
        const probe = document.createElement('canvas');
        probe.width = probe.height = 1;
        const ctx = probe.getContext('2d');
        ctx.drawImage(image, 0, 0, 1, 1);
        ctx.getImageData(0, 0, 1, 1);
        finish(image);
      } catch { finish(null); }
    };
    image.onerror = () => finish(null);
    image.src = url;
  });
  imageCache.set(url, task);
  task.then(image => { if (!image) imageCache.delete(url); });
  return task;
}

async function preloadImages(profiles) {
  const paths = [...new Set(profiles.map(profile => profile.logo).filter(Boolean))];
  const images = new Map();
  let cursor = 0;
  await Promise.all(Array.from({ length: Math.min(12, paths.length) }, async () => {
    while (cursor < paths.length) {
      const path = paths[cursor++];
      images.set(path, await loadImage(path));
    }
  }));
  return images;
}

function rounded(ctx, x, y, w, h, radius, color) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, Math.max(0, Math.min(radius, w / 2, h / 2)));
  ctx.fillStyle = color;
  ctx.fill();
}

function text(ctx, value, x, y, size, color, width, align = 'left', weight = 600) {
  ctx.font = `${weight} ${Math.max(1, size)}px system-ui, sans-serif`;
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'middle';
  let label = String(value ?? '');
  if (width && ctx.measureText(label).width > width) {
    while (label.length && ctx.measureText(label + '…').width > width) label = label.slice(0, -1);
    label += '…';
  }
  ctx.fillText(label, x, y);
}

function avatar(ctx, profile, image, x, y, size) {
  const radius = Math.max(1, size * .13);
  rounded(ctx, x, y, size, size, radius, '#344258');
  if (image) {
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x, y, size, size, radius); ctx.clip();
    // Keep complete logos and transparent artwork visible inside the tile.
    const contain = /\.(svg|png)(?:[?#]|$)/i.test(profile.logo || '') ||
      profile.type === 'party' || profile.type === 'ideology';
    const scale = (contain ? Math.min : Math.max)(size / image.naturalWidth, size / image.naturalHeight);
    const w = image.naturalWidth * scale, h = image.naturalHeight * scale;
    ctx.drawImage(image, x + (size - w) / 2, y + (size - h) / 2, w, h);
    ctx.restore();
  } else {
    const initials = String(profile.name || '?').trim().split(/\s+/).slice(0, 2).map(p => p[0] || '').join('').toLocaleUpperCase('pl');
    text(ctx, initials, x + size / 2, y + size / 2, size * .34, '#d4f7e6', size * .9, 'center', 800);
  }
}

const tierColor = tier => /^#[0-9a-f]{6}$/i.test(tier.color) ? tier.color : '#9da8b8';

function cellMetrics(size, names, compact = false) {
  const gap = Math.max(2, Math.round(size * .13));
  const font = Math.max(4, Math.round(size * .23));
  const label = names ? Math.ceil(font * 1.45) : 0;
  const width = Math.ceil(size * (names && !compact ? 1.5 : 1)) + gap;
  return { size, gap, font, label, width, height: size + label + gap };
}

function tierPlan(items, width, height, names, unit) {
  const labelWidth = Math.min(width * .22, clamp(width * .12, 45, 190));
  const inset = Math.max(3, unit * .012);
  const rowGap = Math.max(2, unit * .008);
  for (let size = Math.floor(Math.min(140, width * .12, height / 2)); size >= 2; size--) {
    const cell = cellMetrics(size, names);
    const columns = Math.max(1, Math.floor((width - labelWidth - inset * 2 + cell.gap) / cell.width));
    const rows = items.map(group => Math.max(1, Math.ceil(group.length / columns)));
    const heights = rows.map(n => Math.max(unit * .045, n * cell.height + inset * 2));
    const needed = heights.reduce((a, b) => a + b, 0) + rowGap * (items.length - 1);
    if (needed <= height) return { cell, columns, rows, heights, needed, labelWidth, inset, rowGap };
  }
  return null;
}

function gaussianPlan(items, width, height, names, unit) {
  const binWidth = width / items.length;
  const inset = Math.max(2, Math.min(binWidth * .07, unit * .012));
  const heading = Math.max(8, unit * .045);
  const plot = Math.max(12, Math.min(height * .28, unit * .24));
  const labels = Math.max(10, unit * .055);
  for (let size = Math.floor(Math.min(120, binWidth - inset * 2, height / 2)); size >= 2; size--) {
    const cell = cellMetrics(size, names, true);
    const columns = Math.max(1, Math.floor((binWidth - inset * 2 + cell.gap) / cell.width));
    const rows = items.map(group => Math.ceil(group.length / columns));
    const gridHeight = Math.max(1, ...rows) * cell.height;
    const needed = heading + plot + labels + gridHeight + inset * 2;
    if (needed <= height) return { cell, columns, rows, inset, heading, plot, labels, gridHeight, needed };
  }
  return null;
}

function drawTiers(ctx, state, items, images, x, y, w, h, plan, names, unit) {
  const { cell, columns, rows, heights, needed, labelWidth, inset, rowGap } = plan;
  const extra = Math.max(0, h - needed);
  const weight = rows.reduce((a, b) => a + b, 0);
  for (let i = 0; i < items.length; i++) {
    const tier = state.tiers[i], group = items[i];
    const rowHeight = heights[i] + extra * rows[i] / weight;
    const color = tierColor(tier);
    rounded(ctx, x, y, w, rowHeight, unit * .012, '#202a3b');
    rounded(ctx, x, y, labelWidth, rowHeight, unit * .012, color);
    text(ctx, tier.name, x + labelWidth / 2, y + rowHeight / 2 - cell.font, Math.min(labelWidth * .32, cell.size * .55 + 9), '#10151e', labelWidth * .88, 'center', 800);
    text(ctx, group.length, x + labelWidth / 2, y + rowHeight / 2 + cell.font * 1.2, Math.max(4, cell.font), '#24303b', labelWidth * .85, 'center');
    const startY = y + (rowHeight - rows[i] * cell.height + cell.gap) / 2;
    group.forEach((profile, index) => {
      const col = index % columns, row = Math.floor(index / columns);
      const cx = x + labelWidth + inset + col * cell.width + cell.width / 2;
      const ay = startY + row * cell.height;
      avatar(ctx, profile, images.get(profile.logo), cx - cell.size / 2, ay, cell.size);
      if (names) text(ctx, profile.name, cx, ay + cell.size + cell.label / 2, cell.font, '#dce5f1', cell.width - cell.gap, 'center', 500);
    });
    y += rowHeight + rowGap;
  }
}

function drawGaussian(ctx, state, items, images, x, y, w, h, plan, names, unit) {
  const { cell, columns, rows, inset, heading, plot, labels } = plan;
  const binWidth = w / items.length;
  // Give spare space to the plot first, then to the avatar grid.
  const plotHeight = plot + Math.min(Math.max(0, h - plan.needed) * .35, unit * .23);
  const gridY = y + heading + plotHeight + labels + inset;
  const gridHeight = h - (gridY - y) - inset;
  const weights = gaussianWeights(items.length, state.gaussianSpread);
  const max = Math.max(...weights, 1);
  const total = state.participantIds?.filter(id => !state.trashIds?.includes(id) && !state.removedIds?.includes(id)).length ?? items.reduce((n, group) => n + group.length, 0);
  const capacities = calculateCapacities(total, items.length, items.map(group => group.length), state.gaussianSpread);
  rounded(ctx, x, y, w, h, unit * .014, '#1a2332');
  text(ctx, 'Rozkład Gaussa', x + inset * 2, y + heading / 2, heading * .52, '#edf4ff', w * .6, 'left', 800);
  text(ctx, total + ' uczestników', x + w - inset * 2, y + heading / 2, heading * .36, '#b9c9de', w * .32, 'right');
  const top = y + heading + inset, base = y + heading + plotHeight - inset;
  items.forEach((group, i) => {
    const bx = x + i * binWidth;
    ctx.fillStyle = tierColor(state.tiers[i]); ctx.globalAlpha = .09;
    ctx.fillRect(bx + 1, top, binWidth - 2, h - heading - inset * 2);
    ctx.globalAlpha = 1;
    text(ctx, state.tiers[i].name, bx + binWidth / 2, base + labels * .32, Math.min(labels * .38, binWidth * .2), tierColor(state.tiers[i]), binWidth - 4, 'center', 800);
    text(ctx, group.length + ' / ' + capacities[i], bx + binWidth / 2, base + labels * .76, Math.min(labels * .27, binWidth * .15), '#b9c9de', binWidth - 4, 'center');
    const startY = gridY + Math.max(0, (gridHeight - rows[i] * cell.height) / 2);
    group.forEach((profile, index) => {
      const col = index % columns, row = Math.floor(index / columns);
      const cx = bx + (binWidth - columns * cell.width + cell.gap) / 2 + col * cell.width + cell.size / 2;
      const ay = startY + row * cell.height;
      avatar(ctx, profile, images.get(profile.logo), cx - cell.size / 2, ay, cell.size);
      if (names) text(ctx, profile.name, cx, ay + cell.size + cell.label / 2, cell.font, '#dce5f1', cell.width - cell.gap, 'center', 500);
    });
  });
  ctx.beginPath();
  // Smooth interpolation between the existing Gaussian weights.
  for (let sample = 0; sample <= 120; sample++) {
    const position = sample / 120, index = position * (weights.length - 1);
    const low = Math.floor(index), high = Math.min(weights.length - 1, low + 1);
    const t = index - low, t2 = t * t, t3 = t2 * t;
    const before = weights[Math.max(0, low - 1)], after = weights[Math.min(weights.length - 1, high + 1)];
    const m0 = low === 0 ? weights[high] - weights[low] : (weights[high] - before) / 2;
    const m1 = high === weights.length - 1 ? weights[high] - weights[low] : (after - weights[low]) / 2;
    const value = Math.max(0, (2 * t3 - 3 * t2 + 1) * weights[low] + (t3 - 2 * t2 + t) * m0 +
      (-2 * t3 + 3 * t2) * weights[high] + (t3 - t2) * m1);
    const px = x + binWidth / 2 + position * (w - binWidth);
    const py = base - value / max * (base - top);
    if (!sample) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.strokeStyle = '#a4edcf'; ctx.lineWidth = Math.max(2, unit * .003);
  ctx.lineJoin = ctx.lineCap = 'round'; ctx.stroke();
}

export async function renderExport(canvas, state, profilesById, { width, height, names = true, date = true, mode = 'tiers' }) {
  const items = state.tiers.map(tier => (state.assignments[tier.id] || []).map(id => profilesById.get(id)).filter(Boolean));
  const images = await preloadImages(items.flat());
  const unit = Math.min(width, height), pad = Math.round(unit * .035);
  const header = Math.round(unit * .085), footer = Math.round(unit * .04);
  const w = width - pad * 2, available = height - pad * 2 - header - footer;
  const gap = Math.max(6, unit * .014);
  const both = mode === 'both' && state.mode === 'gaussian';
  const gaussian = mode === 'gaussian' && state.mode === 'gaussian';
  let tierHeight = available, chartHeight = available, tiers, chart;
  // Compress decorative spacing only when a dense ranking needs it.
  for (const density of [1, .75, .5, .3]) {
    const layoutUnit = unit * density;
    if (both) {
      let best = -1;
      for (let fraction = .25; fraction <= .8; fraction += .025) {
        const th = (available - gap) * fraction, gh = available - gap - th;
        const tp = tierPlan(items, w, th, names, layoutUnit), gp = gaussianPlan(items, w, gh, names, layoutUnit);
        if (!tp || !gp) continue;
        const score = Math.sqrt(tp.cell.size * gp.cell.size);
        if (score > best) { best = score; tiers = tp; chart = gp; tierHeight = th; chartHeight = gh; }
      }
    } else if (gaussian) chart = gaussianPlan(items, w, chartHeight, names, layoutUnit);
    else tiers = tierPlan(items, w, tierHeight, names, layoutUnit);
    if (both ? tiers && chart : gaussian ? chart : tiers) break;
  }
  if ((both && (!tiers || !chart)) || (gaussian && !chart) || (!both && !gaussian && !tiers)) {
    throw new Error('Za dużo profili dla tego kadru. Wybierz inny format lub wyłącz nazwy.');
  }
  canvas.width = width; canvas.height = height;
  const ctx = canvas.getContext('2d');
  const bg = ctx.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#182336'); bg.addColorStop(1, '#10151e');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, width, height);
  rounded(ctx, pad, pad, Math.max(3, unit * .004), header * .65, 3, '#8ee2be');
  text(ctx, 'NeoLista', pad + unit * .018, pad + header * .24, header * .38, '#f3f5f8', w * .5, 'left', 800);
  text(ctx, state.title || 'Mój ranking', pad + unit * .018, pad + header * .64, header * .23, '#b9c9de', w * .68);
  const total = items.reduce((n, group) => n + group.length, 0);
  text(ctx, total + ' ocenionych profili', width - pad, pad + header * .3, header * .19, '#b9c9de', w * .28, 'right');
  let y = pad + header;
  if (tiers) { drawTiers(ctx, state, items, images, pad, y, w, tierHeight, tiers, names, unit); y += tierHeight + gap; }
  if (chart) drawGaussian(ctx, state, items, images, pad, y, w, chartHeight, chart, names, unit);
  text(ctx, 'Ułożone w NeoLiście', pad, height - pad - footer / 2, footer * .38, '#a7b6cb', w * .6);
  if (date) text(ctx, new Date().toLocaleDateString('pl-PL'), width - pad, height - pad - footer / 2, footer * .38, '#a7b6cb', w * .3, 'right');
  return { width, height, profileCount: total, gaussianIncluded: Boolean(chart), missingImages: [...images.values()].filter(image => !image).length };
}

export function canvasBlob(canvas) {
  return new Promise((resolve, reject) => {
    try { canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('Nie udało się utworzyć obrazu PNG.')), 'image/png'); }
    catch (error) { reject(error); }
  });
}
