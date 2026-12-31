/* Sample visible cards once per image URL. Failed samples are cached too. */
(() => {
  'use strict';
  const cache = new Map();
  const pending = new WeakMap();
  const profileCache = new Map();
  const requests = new WeakMap();
  function sample(url) {
    if (cache.has(url)) return cache.get(url);
    const request = new Promise(resolve => {
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 48;
          const context = canvas.getContext('2d', { willReadFrequently: true });
          if (!context) { resolve(null); return; }
          context.drawImage(image, 0, 0, 48, 48);
          const pixels = context.getImageData(0, 0, 48, 48).data;
          const bins = new Map();
          for (let i = 0; i < pixels.length; i += 4) {
            const [r, g, b, alpha] = pixels.subarray(i, i + 4);
            if (alpha < 160) continue;
            const max = Math.max(r, g, b), min = Math.min(r, g, b);
            if (max > 235 && max - min < 20) continue;
            const rgb = [r, g, b].map(n => Math.min(255, Math.round(n / 24) * 24));
            const key = rgb.join(',');
            bins.set(key, (bins.get(key) || 0) + 1 + (max ? (max - min) / max : 0));
          }
          const colors = [...bins].sort((a, b) => b[1] - a[1]).map(([key]) => key.split(',').map(Number));
          const chosen = [];
          for (const rgb of colors) {
            if (chosen.every(other => Math.hypot(...rgb.map((v, i) => v - other[i])) > 55)) chosen.push(rgb);
            if (chosen.length === 3) break;
          }
          resolve(chosen.length ? chosen : null);
        } catch { resolve(null); } // Includes canvas security errors.
      };
      image.onerror = () => resolve(null);
      image.src = url;
    });
    cache.set(url, request);
    return request;
  }
  function apply(card, url) {
    sample(url).then(colors => {
      if (!colors || !card.isConnected) return;
      colors.forEach((rgb, i) => card.style.setProperty('--profile-color-' + (i + 1), rgb.join(', ')));
      card.style.setProperty('--profile-color-2', (colors[1] || colors[0]).join(', '));
      card.style.setProperty('--profile-color-3', (colors[2] || colors[1] || colors[0]).join(', '));
      card.dataset.palette = 'image';
    });
  }
  const observer = 'IntersectionObserver' in window ? new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      observer.unobserve(entry.target);
      const url = pending.get(entry.target);
      if (url) apply(entry.target, url);
    }
  }, { rootMargin: '200px' }) : null;
  function applyTo(element, profileId, url) {
    const token = {};
    requests.set(element, token);
    delete element.dataset.palette;
    for (let i = 1; i <= 3; i++) element.style.removeProperty('--profile-color-' + i);
    if (!url) return;
    const key = JSON.stringify([profileId, url]);
    if (!profileCache.has(key)) profileCache.set(key, sample(url));
    profileCache.get(key).then(colors => {
      if (!colors || requests.get(element) !== token) return;
      for (let i = 0; i < 3; i++) {
        element.style.setProperty('--profile-color-' + (i + 1), (colors[i] || colors[colors.length - 1]).join(', '));
      }
      element.dataset.palette = 'image';
    });
  }
  window.NeoImagePalette = {
    applyTo,
    observe(card, url) {
      if (!url) return;
      pending.set(card, url);
      if (observer) observer.observe(card);
      else apply(card, url);
    },
    reset() { observer?.disconnect(); }
  };
})();
