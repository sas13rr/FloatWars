export const FLAG_LAYOUTS = ['h3', 'v3', 'bicolor'];
export const FLAG_SYMBOLS = ['none', 'star', 'cross', 'crown', 'shield'];
export const FLAG_PALETTE = [
  ['#3b82f6', 'Błękitny'],
  ['#f8fafc', 'Biały'],
  ['#1d4ed8', 'Granatowy'],
  ['#dc2626', 'Czerwony'],
  ['#fbbf24', 'Złoty'],
  ['#15803d', 'Zielony'],
  ['#7e22ce', 'Fioletowy'],
  ['#ea580c', 'Pomarańczowy'],
  ['#111827', 'Czarny'],
];

export const DEFAULT_PLAYER_FLAG = Object.freeze({
  layout: 'h3',
  colors: Object.freeze(['#3b82f6', '#f8fafc', '#1d4ed8']),
  symbol: 'none',
});

const PALETTE_COLORS = new Set(FLAG_PALETTE.map(([color]) => color));
const FLAG_WIDTH = 90;
const FLAG_HEIGHT = 60;
const SYMBOL_FILL = '#fff4d6';
const SYMBOL_STROKE = '#111827';
const SYMBOL_STROKE_WIDTH = 2.5;
const SYMBOL_PATHS = {
  star: 'M45 10 L50.8 23.2 L65 24.5 L54.2 34 L57.5 48 L45 40.5 L32.5 48 L35.8 34 L25 24.5 L39.2 23.2 Z',
  cross: 'M39 10 H51 V24 H65 V36 H51 V50 H39 V36 H25 V24 H39 Z',
  crown: 'M24 18 L36 27 L45 13 L54 27 L66 18 L61 44 H29 Z',
  shield: 'M29 15 L45 11 L61 15 V28 Q61 40 45 49 Q29 40 29 28 Z',
};
const canvasSymbolPaths = new Map();
const PHOTO_WIDTH = 160;
const PHOTO_HEIGHT = 108;
const PHOTO_MAX_LENGTH = 40 * 1024; // Akceptuj również wcześniej zapisane flagi.
const PHOTO_UPLOAD_MAX_LENGTH = 20 * 1024;
const PHOTO_MAX_FILE_BYTES = 20 * 1024 * 1024;
const PHOTO_SOURCE = /^data:image\/(?:webp|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

export async function makePhotoFlag(file) {
  if (!file || (file.type && !file.type.startsWith('image/')) || file.size > PHOTO_MAX_FILE_BYTES) {
    throw new Error('Wybierz zdjęcie do 20 MB.');
  }
  try {
    const source = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.addEventListener('load', () => resolve(reader.result), { once: true });
      reader.addEventListener('error', () => reject(reader.error), { once: true });
      reader.addEventListener('abort', () => reject(new Error('Anulowano odczyt zdjęcia.')), { once: true });
      reader.readAsDataURL(file);
    });
    const photo = await new Promise((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('Przeglądarka nie obsługuje tego formatu zdjęcia.'));
      image.src = source;
    });
    const canvas = document.createElement('canvas');
    canvas.width = PHOTO_WIDTH;
    canvas.height = PHOTO_HEIGHT;
    const ctx = canvas.getContext('2d', { alpha: false });
    const scale = Math.max(PHOTO_WIDTH / photo.naturalWidth, PHOTO_HEIGHT / photo.naturalHeight);
    const width = PHOTO_WIDTH / scale;
    const height = PHOTO_HEIGHT / scale;
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, PHOTO_WIDTH, PHOTO_HEIGHT);
    ctx.drawImage(photo, (photo.naturalWidth - width) / 2, (photo.naturalHeight - height) / 2,
      width, height, 0, 0, PHOTO_WIDTH, PHOTO_HEIGHT);

    for (const type of ['image/webp', 'image/jpeg']) {
      for (const quality of [0.82, 0.72, 0.6, 0.45, 0.3]) {
        const image = canvas.toDataURL(type, quality);
        if (!image.startsWith(`data:${type};base64,`)) break;
        if (image.length <= PHOTO_UPLOAD_MAX_LENGTH) return { image };
      }
    }
    throw new Error('Nie udało się zmniejszyć zdjęcia do 20 KB.');
  } catch (error) {
    throw new Error(error?.message || 'Nie udało się przygotować zdjęcia.');
  }
}

export function normalizePlayerFlag(flag) {
  if (typeof flag?.image === 'string') {
    return flag.image.length <= PHOTO_MAX_LENGTH && PHOTO_SOURCE.test(flag.image)
      ? { image: flag.image } : null;
  }
  if (!FLAG_LAYOUTS.includes(flag?.layout) || !FLAG_SYMBOLS.includes(flag?.symbol)) return null;
  if (!Array.isArray(flag.colors) || flag.colors.length !== 3) return null;
  const [first, second, third] = flag.colors;
  if (![first, second, third].every((color) => PALETTE_COLORS.has(color))) return null;
  return { layout: flag.layout, colors: [first, second, third], symbol: flag.symbol };
}

function getStripes({ layout, colors }) {
  if (layout === 'v3') {
    return colors.map((color, i) => [i * 30, 0, 30, FLAG_HEIGHT, color]);
  }
  const stripeHeight = layout === 'bicolor' ? 30 : 20;
  return colors.slice(0, FLAG_HEIGHT / stripeHeight).map((color, i) => [
    0, i * stripeHeight, FLAG_WIDTH, stripeHeight, color,
  ]);
}

const flagSourcesByDesign = new Map();
const flagSourcesByObject = new WeakMap();

export function playerFlagImageSource(flag) {
  const cached = flag && flagSourcesByObject.get(flag);
  if (cached) return cached;
  const design = normalizePlayerFlag(flag) || DEFAULT_PLAYER_FLAG;
  if (design.image) {
    flagSourcesByObject.set(flag, design.image);
    return design.image;
  }
  const key = `${design.layout}:${design.symbol}:${design.colors.join(',')}`;
  let source = flagSourcesByDesign.get(key);
  if (source) {
    if (flag && typeof flag === 'object') flagSourcesByObject.set(flag, source);
    return source;
  }
  const stripes = getStripes(design).map(([x, y, w, h, color]) =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${color}"/>`
  ).join('');
  const path = SYMBOL_PATHS[design.symbol];
  const symbol = path
    ? `<path d="${path}" fill="${SYMBOL_FILL}" stroke="${SYMBOL_STROKE}" stroke-width="${SYMBOL_STROKE_WIDTH}" stroke-linejoin="round"/>`
    : '';
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${FLAG_WIDTH} ${FLAG_HEIGHT}">${stripes}${symbol}</svg>`;
  source = `data:image/svg+xml,${encodeURIComponent(svg)}`;
  if (flagSourcesByDesign.size >= 256) flagSourcesByDesign.delete(flagSourcesByDesign.keys().next().value);
  flagSourcesByDesign.set(key, source);
  if (flag && typeof flag === 'object') flagSourcesByObject.set(flag, source);
  return source;
}

export function paintPlayerFlag(ctx, x, y, width, height, flag) {
  const design = flag?.image ? DEFAULT_PLAYER_FLAG : normalizePlayerFlag(flag) || DEFAULT_PLAYER_FLAG;
  ctx.save();
  try {
    ctx.translate(x, y);
    ctx.scale(width / FLAG_WIDTH, height / FLAG_HEIGHT);
    for (const [left, top, w, h, color] of getStripes(design)) {
      ctx.fillStyle = color;
      ctx.fillRect(left, top, w, h);
    }
    const path = SYMBOL_PATHS[design.symbol];
    if (path) {
      if (!canvasSymbolPaths.has(design.symbol)) {
        canvasSymbolPaths.set(design.symbol, new Path2D(path));
      }
      const shape = canvasSymbolPaths.get(design.symbol);
      ctx.lineWidth = SYMBOL_STROKE_WIDTH;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = SYMBOL_STROKE;
      ctx.fillStyle = SYMBOL_FILL;
      ctx.fill(shape);
      ctx.stroke(shape);
    }
  } finally {
    ctx.restore();
  }
}

export function bindFlagPhotoClipboard(dialog, button, onPhoto, onError, enabled) {
  const fallback = 'Użyj Ctrl+V lub skopiuj najpierw obrazek';
  dialog.addEventListener('paste', async (event) => {
    try {
      if (!dialog.open || !enabled()) return;
      const file = [...(event.clipboardData?.items ?? [])]
        .find((item) => item.kind === 'file' && item.type.startsWith('image/'))?.getAsFile();
      if (!file) return;
      event.preventDefault();
      await onPhoto(file);
    } catch { onError(fallback); }
  });
  button.addEventListener('click', async () => {
    try {
      if (!dialog.open || !enabled()) return;
      const items = await navigator.clipboard.read();
      for (const item of items) {
        const type = item.types.find((value) => value.startsWith('image/'));
        if (type) {
          const image = await item.getType(type);
          if (dialog.open && enabled()) await onPhoto(image);
          return;
        }
      }
      onError(fallback);
    } catch { onError(fallback); }
  });
}
