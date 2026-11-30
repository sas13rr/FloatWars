import { paintPlayerFlag } from './playerFlag.js';
/**
 * Dedykowany renderer ikonicznych mini-modeli 2.5D pixel-art dla stolic i zabytków FloatWars.
 * Każdy model posiada:
 * - rzucany ukośny cień na mapie,
 * - wyraźny ciemny obrys zapewniający ostrość na jasnym i ciemnym terenie,
 * - bryłę 2.5D z oświetloną lewą/górną ścianą i zacienioną prawą ścianą.
 */

const TALL_BEACON_MODELS = new Set([
  'eiffel',
  'burj_khalifa',
  'tokyo_tower',
  'pkin',
  'spire_tower',
  'arabian_spire',
  'twin_towers',
]);

/**
 * Rysuje estetyczny kamienny postument/cokół z miękkim cieniem kierunkowym pod budynkiem.
 */
function drawStonePlinth(ctx, cx, cy, u, radiusX = 7, isPlayerCapital = false) {
  const rx = Math.round(radiusX * u);
  const ry = Math.max(2, Math.round(radiusX * 0.44 * u));

  // Miękki cień kierunkowy pod cokołem
  ctx.save();
  ctx.fillStyle = 'rgba(7, 15, 24, 0.38)';
  ctx.beginPath();
  ctx.ellipse(
    Math.round(cx + 2.2 * u),
    Math.round(cy + 2.2 * u),
    rx + Math.max(2, u * 1.5),
    ry + Math.max(1, u),
    0.12,
    0,
    Math.PI * 2
  );
  ctx.fill();

  // Dolny stopień cokołu (ciemny kamień)
  ctx.fillStyle = '#1b2836';
  ctx.fillRect(Math.round(cx - rx - u), Math.round(cy - u), Math.round((rx + u) * 2), Math.round(4 * u));
  // Górna płyta cokołu (jasny piaskowiec / złota obwódka dla Stolicy Gracza)
  ctx.fillStyle = isPlayerCapital ? '#e9c878' : '#738290';
  ctx.fillRect(Math.round(cx - rx), Math.round(cy - u), Math.round(rx * 2), Math.round(2 * u));
  ctx.fillStyle = isPlayerCapital ? '#fff1bd' : '#a8b7c4';
  ctx.fillRect(Math.round(cx - rx), Math.round(cy - u), Math.round(rx * 2), Math.max(1, Math.round(u * 0.8)));
  ctx.restore();
}

/**
 * Rysuje złotą pulsującą aurę / pierścień pod aktywną Stolicą.
 */
function drawCapitalGoldAura(ctx, cx, cy, u, animTimeSec, isPlayerCapital) {
  const pulse = 0.5 + 0.5 * Math.sin(animTimeSec * 3.1);
  const baseR = Math.max(10, (isPlayerCapital ? 12 : 9) * u);
  const r = baseR + pulse * (isPlayerCapital ? 4 : 2) * Math.max(1, u * 0.55);

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy + u, r, r * 0.52, 0, 0, Math.PI * 2);
  ctx.fillStyle = isPlayerCapital
    ? `rgba(244, 190, 82, ${(0.18 + pulse * 0.1).toFixed(3)})`
    : `rgba(240, 180, 67, ${(0.08 + pulse * 0.05).toFixed(3)})`;
  ctx.fill();
  ctx.lineWidth = isPlayerCapital ? 1.8 : 1.1;
  ctx.strokeStyle = isPlayerCapital
    ? `rgba(255, 224, 128, ${(0.72 + pulse * 0.22).toFixed(3)})`
    : `rgba(240, 180, 67, ${(0.38 + pulse * 0.18).toFixed(3)})`;
  ctx.stroke();
  ctx.restore();
}

/**
 * Rysuje subtelną srebrno-błękitną aurę pod Dużym Miastem (historycznym po podbiciu lub ulepszonym).
 */
function drawGrandCitySilverBlueAura(ctx, cx, cy, u, animTimeSec = 0) {
  const pulse = 0.5 + 0.5 * Math.sin(animTimeSec * 2.6 + cx * 0.03);
  const baseR = Math.max(9, 10.5 * u);
  const r = baseR + pulse * 2.4 * Math.max(1, u * 0.5);

  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy + u, r, r * 0.52, 0, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(125, 211, 252, ${(0.14 + pulse * 0.08).toFixed(3)})`;
  ctx.fill();
  ctx.lineWidth = 1.45;
  ctx.strokeStyle = `rgba(186, 230, 253, ${(0.56 + pulse * 0.24).toFixed(3)})`;
  ctx.stroke();
  ctx.restore();
}

/**
 * Rysuje delikatnie powiewającą chorągiewkę w kolorze właściciela (lub ciemnoszarą dla wolnych stolic).
 */
function drawAnimatedPennant(ctx, anchorX, anchorY, u, flagColor, animTimeSec) {
  const wave1 = Math.round(Math.sin(animTimeSec * 5.2 + anchorX * 0.07) * 0.65);
  const wave2 = Math.round(Math.sin(animTimeSec * 5.2 + anchorX * 0.07 - 1.3) * 0.9);
  const poleH = Math.max(7, Math.round(8 * u));
  const segW = Math.max(2, Math.round(2 * u));
  const segH = Math.max(2, Math.round(2.4 * u));

  // Maszt
  ctx.fillStyle = '#111b26';
  ctx.fillRect(anchorX - 1, anchorY - poleH - 1, Math.max(2, u + 1), poleH + 2);
  ctx.fillStyle = '#eef4fa';
  ctx.fillRect(anchorX, anchorY - poleH, Math.max(1, u), poleH);

  // 3-segmentowa chorągiewka z lekkim falowaniem
  const topY = anchorY - poleH;
  ctx.fillStyle = '#111b26';
  ctx.fillRect(anchorX + Math.max(1, u), topY - 1, segW * 3 + 1, segH + 2);

  ctx.fillStyle = flagColor;
  ctx.fillRect(anchorX + Math.max(1, u), topY, segW, segH);
  ctx.fillRect(anchorX + Math.max(1, u) + segW, topY + wave1, segW, segH);
  ctx.fillRect(anchorX + Math.max(1, u) + segW * 2, topY + wave2, segW, Math.max(1, segH - 1));
}

/**
 * Rysuje subtelnie pulsujące czerwone światełko ostrzegawcze na iglicach wysokich wież.
 */
function drawTowerBeacon(ctx, cx, tipY, u, animTimeSec) {
  const blink = 0.45 + 0.55 * Math.sin(animTimeSec * 4.4 + cx * 0.05);
  const r = Math.max(1.5, u * 0.95);
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, tipY, r * 2.2, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 62, 54, ${(0.22 * blink).toFixed(3)})`;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(cx, tipY, r, 0, Math.PI * 2);
  ctx.fillStyle = `rgba(255, 86, 76, ${(0.62 + 0.38 * blink).toFixed(3)})`;
  ctx.fill();
  ctx.restore();
}

/**
 * Rysuje złotą koronę (dla Stolicy Gracza oraz Korony Lidera nad nickiem).
 */
export function drawCrownIcon25D(ctx, cx, cy, scale = 1) {
  const s = Math.max(1, scale);
  ctx.save();
  ctx.translate(Math.round(cx), Math.round(cy));
  ctx.beginPath();
  ctx.moveTo(-7 * s, 3 * s);
  ctx.lineTo(-8 * s, -4 * s);
  ctx.lineTo(-3.5 * s, 0);
  ctx.lineTo(0, -6 * s);
  ctx.lineTo(3.5 * s, 0);
  ctx.lineTo(8 * s, -4 * s);
  ctx.lineTo(7 * s, 3 * s);
  ctx.closePath();
  ctx.fillStyle = '#f5c249';
  ctx.fill();
  ctx.lineWidth = Math.max(1, s * 0.9);
  ctx.strokeStyle = '#141e29';
  ctx.stroke();

  // Złoty pas u dołu + klejnot
  ctx.fillStyle = '#fff1b3';
  ctx.fillRect(-5 * s, 0.8 * s, 10 * s, 1.4 * s);
  ctx.fillStyle = '#ef4444';
  ctx.fillRect(-1 * s, -2 * s, 2 * s, 2 * s);
  ctx.restore();
}

/**
 * Mniejsza zabudowa miejska 2.5D dla zwykłego miasta gracza (wyraźnie odróżniona od Stolicy).
 */
export function drawPlayerCity25D(ctx, cx, cy, u, ownerColor = '#3b82f6', animTimeSec = 0, isHovered = false) {
  const px = (dx, dy, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(cx + dx * u),
      Math.round(cy + dy * u),
      Math.round(w * u),
      Math.round(h * u)
    );
  };

  drawStonePlinth(ctx, cx, cy, u, 5.2, false);

  const outline = '#121b25';
  const roofHi = isHovered ? '#fff3c4' : '#c96b52';
  const roofDark = '#8c4432';

  // Lewy domek
  px(-5, -5, 5, 6, outline);
  px(-4, -4, 2, 4, '#e6dfd0');
  px(-2, -4, 1, 4, '#9a9285');
  px(-5, -6, 5, 2, outline);
  px(-4, -6, 3, 1, roofHi);

  // Prawy domek
  px(1, -4, 4, 5, outline);
  px(2, -3, 1, 3, '#ded7c8');
  px(3, -3, 1, 3, '#8f877b');
  px(1, -5, 4, 1, roofDark);

  // Środkowy wyższy budynek miejski (ratusz)
  px(-2, -8, 5, 9, outline);
  px(-1, -7, 2, 7, '#f0eadb');
  px(1, -7, 1, 7, '#a19a8c');
  px(-1, -5, 1, 1, '#31495e');
  px(-1, -3, 1, 1, '#31495e');
  px(-2, -9, 5, 2, outline);
  px(-1, -9, 3, 1, ownerColor);

  // Niewielki proporzec właściciela
  drawAnimatedPennant(ctx, Math.round(cx + 3 * u), Math.round(cy - 1 * u), Math.max(1, u * 0.72), ownerColor, animTimeSec);
  return 10;
}

/**
 * Większa, reprezentacyjna zabudowa 2.5D dla ulepszonego Dużego Miasta (metropolii)
 * z subtelną srebrno-błękitną aurą odróżniającą je od zwykłych miast i złotej Stolicy.
 */
export function drawGrandCity25D(ctx, cx, cy, u, ownerColor = '#3b82f6', animTimeSec = 0, isHovered = false) {
  const px = (dx, dy, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(cx + dx * u),
      Math.round(cy + dy * u),
      Math.round(w * u),
      Math.round(h * u)
    );
  };

  drawGrandCitySilverBlueAura(ctx, cx, cy, u, animTimeSec);
  drawStonePlinth(ctx, cx, cy, u, 7.2, false);

  const outline = '#0f1824';
  const glassLight = isHovered ? '#e0f2fe' : '#bae6fd';
  const glassMid = '#60a5fa';
  const glassDark = '#335c81';
  const stoneLight = isHovered ? '#f8fafc' : '#e2e8f0';
  const stoneDark = '#8b9cb0';

  // Lewa nowoczesna wieża metropolii
  px(-7, -9, 5, 10, outline);
  px(-6, -8, 2, 8, stoneLight);
  px(-4, -8, 1, 8, stoneDark);
  px(-6, -7, 1, 1, glassLight);
  px(-6, -5, 1, 1, glassLight);
  px(-6, -3, 1, 1, '#fde68a');
  px(-7, -10, 5, 2, outline);
  px(-6, -10, 3, 1, glassMid);

  // Prawa wieża biurowo-mieszkalna
  px(2, -8, 5, 9, outline);
  px(3, -7, 2, 7, '#d8e3ee');
  px(5, -7, 1, 7, '#7d8fa3');
  px(3, -6, 1, 1, glassLight);
  px(3, -4, 1, 1, '#fde68a');
  px(2, -9, 5, 2, outline);
  px(3, -9, 3, 1, ownerColor);

  // Centralny wysoki gmach metropolitalny z błękitno-srebrną iglicą
  px(-3, -13, 6, 14, outline);
  px(-2, -12, 3, 12, stoneLight);
  px(1, -12, 1, 12, glassDark);
  px(-2, -11, 2, 1, glassLight);
  px(-2, -9, 2, 1, glassLight);
  px(-2, -7, 2, 1, glassLight);
  px(-2, -5, 2, 1, '#fde68a');
  px(-2, -3, 2, 1, ownerColor);
  // Korona dachu + srebrno-błękitna iglica
  px(-2, -14, 4, 2, outline);
  px(-1, -14, 2, 1, '#e0f2fe');
  px(0, -17, 1, 3, '#7dd3fc');

  // Proporzec właściciela
  drawAnimatedPennant(ctx, Math.round(cx + 5 * u), Math.round(cy - 1 * u), Math.max(1, u * 0.8), ownerColor, animTimeSec);
  return 16;
}

/**
 * Fort obronny 2.5D (kamienny bastion z blankami i wieżą artyleryjską).
 */
export function drawFort25D(ctx, cx, cy, u, ownerColor = '#38bdf8', animTimeSec = 0, isHovered = false) {
  const px = (dx, dy, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(cx + dx * u),
      Math.round(cy + dy * u),
      Math.round(w * u),
      Math.round(h * u)
    );
  };

  drawStonePlinth(ctx, cx, cy, u, 5.6, false);

  const outline = '#101822';
  const stoneLight = isHovered ? '#eef6ff' : '#cfd9e3';
  const stoneMid = '#8d9ba8';
  const stoneDark = '#566473';

  // Szeroka podstawa bastionu
  px(-6, -4, 12, 5, outline);
  px(-5, -3, 6, 3, stoneLight);
  px(1, -3, 4, 3, stoneDark);
  px(-5, -4, 10, 1, '#e6eef5');

  // Górna wieża obronna z blankami
  px(-4, -9, 8, 6, outline);
  px(-3, -8, 4, 5, stoneLight);
  px(1, -8, 2, 5, stoneMid);

  // Strzelnice
  px(-2, -6, 1, 2, '#1b2836');
  px(1, -6, 1, 2, '#1b2836');

  // Blanki (krenelaż) + kolor właściciela
  px(-5, -10, 2, 2, outline);
  px(-4, -10, 1, 1, stoneLight);
  px(-1, -10, 2, 2, outline);
  px(0, -10, 1, 1, ownerColor);
  px(3, -10, 2, 2, outline);
  px(3, -10, 1, 1, stoneMid);

  // Tarcza / pas herbowy właściciela
  px(-2, -3, 4, 1, ownerColor);

  drawAnimatedPennant(ctx, Math.round(cx + 4 * u), Math.round(cy - 3 * u), Math.max(1, u * 0.72), ownerColor, animTimeSec);
  return 11;
}

export function drawStrategicSite25D(ctx, cx, cy, u, type, ownerColor) {
  ctx.save();
  try {
    drawStonePlinth(ctx, cx, cy, u, 6, false);
    ctx.translate(cx, cy);
    ctx.scale(u, u);
    ctx.fillStyle = '#374751';
    ctx.fillRect(-6, -6, 12, 6);
    ctx.fillStyle = '#829599';
    ctx.fillRect(-5, -6, 6, 4);
    ctx.fillStyle = ownerColor;
    ctx.fillRect(-4, -2, 8, 1);
    if (type === 'silo') {
      ctx.beginPath();
      ctx.ellipse(0, -6, 5.2, 3.5, 0, 0, Math.PI * 2);
      ctx.fillStyle = '#bdc8c0';
      ctx.fill();
      ctx.strokeStyle = '#29343a';
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.fillStyle = '#4d6067';
      ctx.fillRect(-2, -8, 4, 3);
    } else {
      ctx.rotate(-0.55);
      ctx.fillStyle = '#b3cbd3';
      ctx.fillRect(-1, -8, 7, 2);
      ctx.fillRect(-1, -11, 7, 2);
      ctx.fillStyle = '#86efac';
      ctx.fillRect(4, -11, 2, 2);
    }
  } catch (error) {
    console.error('Nie udało się narysować obiektu rakietowego.', error);
  } finally {
    ctx.restore();
  }
}

export function drawMilitaryBase25D(ctx, cx, cy, u, ownerColor, animTimeSec) {
  ctx.save();
  try {
    const rect = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(cx + x * u), Math.round(cy + y * u), Math.round(w * u), Math.round(h * u));
    };

    drawStonePlinth(ctx, cx, cy, u, 8, false);
    rect(-8, -5, 16, 5, '#303729');
    rect(-7, -4, 14, 3, '#62684f');

    rect(-7, -9, 9, 8, '#202824');
    rect(-6, -8, 5, 6, '#a2a77c');
    rect(-1, -8, 2, 6, '#61664b');
    rect(-6, -9, 7, 1, '#c4c79b');
    rect(-5, -6, 2, 1, '#39454a');
    rect(-3, -4, 2, 2, ownerColor);

    rect(2, -12, 4, 9, '#222a27');
    rect(3, -11, 2, 7, '#788171');
    rect(1, -13, 6, 3, '#4c584c');
    rect(2, -13, 4, 1, '#b6c0a5');
    rect(3, -12, 2, 1, '#b8d8df');
    drawAnimatedPennant(ctx, Math.round(cx + 6 * u), Math.round(cy - 5 * u), Math.max(1, u * 0.72), ownerColor, animTimeSec);
  } catch (error) {
    console.error('Nie udało się narysować Bazy wojskowej.', error);
  } finally {
    ctx.restore();
  }
}

/**
 * Port morski 2.5D FloatWars (kamienno-drewniane nabrzeże, magazyn portowy z oknem,
 * dźwig przeładunkowy z wysięgnikiem, boja nawigacyjna oraz chorągiewka właściciela).
 */
export function drawPort25D(ctx, cx, cy, u, ownerColor = '#38bdf8', animTimeSec = 0, isHovered = false) {
  const px = (dx, dy, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(cx + dx * u),
      Math.round(cy + dy * u),
      Math.round(w * u),
      Math.round(h * u)
    );
  };

  drawStonePlinth(ctx, cx, cy, u, 5.8, false);

  const outline = '#0e1722';
  const quayLight = isHovered ? '#d5e2ee' : '#a9bac9';
  const quayDark = '#5c6e80';
  const woodLight = '#b07b49';
  const woodDark = '#754e2b';
  const craneYellow = isHovered ? '#fde047' : '#eab308';
  const craneDark = '#a16207';

  // Kamienny falochron / nabrzeże + drewniane molo wysunięte na prawo
  px(-6, -2, 12, 3, outline);
  px(-5, -1, 7, 1, quayLight);
  px(2, -1, 3, 1, quayDark);
  px(2, 0, 5, 2, outline);
  px(3, 0, 3, 1, woodLight);
  px(3, 1, 3, 1, woodDark);

  // Magazyn portowy po lewej stronie nabrzeża
  px(-6, -7, 7, 6, outline);
  px(-5, -6, 3, 4, '#cfd8e3');
  px(-2, -6, 2, 4, '#7d8fa1');
  px(-6, -8, 7, 2, outline);
  px(-5, -8, 5, 1, ownerColor);
  // Ciepłe okno / brama załadunkowa
  px(-4, -4, 2, 2, '#f59e0b');
  px(-4, -4, 1, 1, '#fef08a');

  // Dźwig portowy (maszt + skośne ramię nad molem + kontener)
  px(1, -10, 2, 9, outline);
  px(1, -9, 1, 7, craneYellow);
  px(2, -9, 1, 7, craneDark);
  px(1, -11, 6, 2, outline);
  px(2, -11, 4, 1, craneYellow);
  // Lina z podniesionym kontenerem w barwie frakcji
  px(5, -9, 1, 3, '#cbd5e1');
  px(4, -6, 3, 3, outline);
  px(5, -5, 1, 1, ownerColor);

  // Delikatnie mrugająca boja / latarnia portowa na końcu mola
  const blink = 0.5 + 0.5 * Math.sin(animTimeSec * 4.2 + cx * 0.09);
  px(6, -1, 2, 2, outline);
  px(6, -1, 1, 1, blink > 0.5 ? '#38bdf8' : '#0284c7');

  drawAnimatedPennant(ctx, Math.round(cx - 5 * u), Math.round(cy - 6 * u), Math.max(1, u * 0.72), ownerColor, animTimeSec);
  return 11;
}

export function drawAirbase25D(ctx, cx, cy, u, ownerColor, animTimeSec) {
  ctx.save();
  try {
    const rect = (x, y, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(Math.round(cx + x * u), Math.round(cy + y * u), Math.round(w * u), Math.round(h * u));
    };

    drawStonePlinth(ctx, cx, cy, u, 8, false);
    rect(-8, -4, 16, 5, '#39424c');
    rect(-7, -4, 14, 3, '#586574');
    for (let x = -6; x <= 5; x += 3) rect(x, -3, 2, 1, '#e5e9d8');
    rect(-7, -9, 8, 5, '#2e3f50');
    rect(-6, -8, 5, 3, '#8eacc2');
    rect(-6, -9, 6, 1, '#bbd7e5');
    rect(-5, -7, 3, 2, '#35516a');
    rect(3, -11, 3, 7, '#c2c8ce');
    rect(5, -10, 1, 6, '#758092');
    rect(2, -13, 5, 3, '#305b73');
    rect(3, -13, 3, 1, '#8ce4ff');
    drawAnimatedPennant(ctx, Math.round(cx + 6 * u), Math.round(cy - 5 * u), Math.max(1, u * 0.72), ownerColor, animTimeSec);
  } catch (error) {
    console.error('Nie udało się narysować Lotniska.', error);
  } finally {
    ctx.restore();
  }
}

export function drawRadar25D(ctx, cx, cy, u, ownerColor) {
  ctx.save();
  try {
    drawStonePlinth(ctx, cx, cy, u, 5, false);
    ctx.translate(cx, cy);
    ctx.scale(u, u);
    ctx.fillStyle = '#273744';
    ctx.fillRect(-3, -4, 6, 4);
    ctx.fillStyle = ownerColor;
    ctx.fillRect(-2, -3, 4, 1);
    ctx.fillStyle = '#9bafbf';
    ctx.fillRect(-1, -9, 2, 6);
    ctx.beginPath();
    ctx.ellipse(0, -9, 6, 3.2, -0.5, 0, Math.PI * 2);
    ctx.fillStyle = '#31495a';
    ctx.strokeStyle = '#b7d1df';
    ctx.lineWidth = 1.1;
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-2, -8);
    ctx.lineTo(3, -12);
    ctx.strokeStyle = '#67e8f9';
    ctx.stroke();
  } catch (error) {
    console.error('Nie udało się narysować Radaru.', error);
  } finally {
    ctx.restore();
  }
}

export function drawFarm25D(ctx, cx, cy, u, level, ownerColor) {
  ctx.save();
  try {
    drawStonePlinth(ctx, cx, cy, u, 8, false);
    ctx.translate(cx, cy);
    ctx.scale(u, u);
    ctx.fillStyle = '#66472c';
    ctx.fillRect(-8, -4, 16, 5);
    ctx.fillStyle = '#e9b955';
    for (let row = 0; row <= level; row += 1) ctx.fillRect(1 + row * 2, -3, 0.9, 3.2);

    ctx.fillStyle = '#d7b17b';
    ctx.fillRect(-7, -8, 7, 7);
    ctx.fillStyle = '#8b5f40';
    ctx.fillRect(-2, -8, 2, 7);
    ctx.beginPath();
    ctx.moveTo(-8, -8);
    ctx.lineTo(-5, -12);
    ctx.lineTo(1, -8);
    ctx.closePath();
    ctx.fillStyle = '#a34d37';
    ctx.fill();
    ctx.fillStyle = ownerColor;
    ctx.fillRect(-6, -6, 2, 1);

    if (level === 3) {
      ctx.fillStyle = '#a6a99b';
      ctx.fillRect(3, -9, 3, 6);
      ctx.fillStyle = '#d7d4be';
      ctx.fillRect(3, -9, 1, 6);
      ctx.fillRect(2.5, -10, 4, 1.5);
    }
  } catch (error) {
    console.error('Nie udało się narysować Gospodarstwa.', error);
  } finally {
    ctx.restore();
  }
}

/**
 * Fabryka 2.5D FloatWars (hala przemysłowa z dachem szedowym, rozświetlonymi oknami,
 * dwoma kominami i subtelnym animowanym dymkiem).
 */
export function drawFactory25D(ctx, cx, cy, u, ownerColor = '#f0b443', animTimeSec = 0, isHovered = false) {
  const px = (dx, dy, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(cx + dx * u),
      Math.round(cy + dy * u),
      Math.round(w * u),
      Math.round(h * u)
    );
  };

  drawStonePlinth(ctx, cx, cy, u, 5.8, false);

  const outline = '#0f1722';
  const brickLight = isHovered ? '#c97a63' : '#a85a47';
  const brickDark = '#6e372b';
  const steelRoof = '#495a6c';
  const steelHi = '#708499';

  // Główna hala przemysłowa
  px(-6, -5, 11, 6, outline);
  px(-5, -4, 6, 4, brickLight);
  px(1, -4, 3, 4, brickDark);

  // Charakterystyczny dach szedowy (zębaty)
  px(-6, -7, 11, 2, outline);
  px(-5, -7, 3, 1, steelHi);
  px(-2, -7, 3, 1, steelRoof);
  px(1, -7, 3, 1, steelHi);

  // Rozświetlone ciepłe okna przemysłowe
  px(-4, -3, 1, 2, '#fde08d');
  px(-2, -3, 1, 2, '#fde08d');
  px(0, -3, 1, 2, '#f5b942');

  // Pas koloru właściciela na elewacji
  px(-5, -5, 9, 1, ownerColor);

  // Dwa kominy z cegły i stali (prawa tylna część)
  px(2, -12, 3, 7, outline);
  px(3, -11, 1, 6, '#96a5b5');
  px(2, -12, 3, 1, '#d96b4e');

  px(-1, -11, 2, 5, outline);
  px(0, -10, 1, 4, '#7d8d9e');

  // Subtelny animowany dymek unoszący się znad kominów
  ctx.save();
  for (let p = 0; p < 3; p += 1) {
    const phase = (animTimeSec * 0.65 + p * 0.34) % 1;
    const smokeX = Math.round(cx + (3.4 + phase * 3.8 + Math.sin(animTimeSec * 2 + p) * 0.6) * u);
    const smokeY = Math.round(cy + (-12.5 - phase * 6.5) * u);
    const smokeR = Math.max(1.2, (1.1 + phase * 1.9) * u * 0.72);
    const alpha = (1 - phase) * 0.44;
    ctx.beginPath();
    ctx.arc(smokeX, smokeY, smokeR, 0, Math.PI * 2);
    ctx.fillStyle = `rgba(218, 228, 238, ${alpha.toFixed(3)})`;
    ctx.fill();
  }
  ctx.restore();

  return 13;
}

export function drawResourceBuilding25D(ctx, cx, cy, u, type, ownerColor, animTimeSec, isHovered) {
  const px = (x, y, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(Math.round(cx + x * u), Math.round(cy + y * u), Math.max(1, Math.round(w * u)), Math.max(1, Math.round(h * u)));
  };
  const face = (color, points) => {
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(cx + points[0][0] * u, cy + points[0][1] * u);
    for (let i = 1; i < points.length; i += 1) {
      ctx.lineTo(cx + points[i][0] * u, cy + points[i][1] * u);
    }
    ctx.closePath();
    ctx.fill();
  };
  const beam = (x1, y1, x2, y2, width, color) => {
    ctx.strokeStyle = color;
    ctx.lineWidth = Math.max(1, width * u);
    ctx.beginPath();
    ctx.moveTo(cx + x1 * u, cy + y1 * u);
    ctx.lineTo(cx + x2 * u, cy + y2 * u);
    ctx.stroke();
  };

  ctx.save();
  try {
    drawStonePlinth(ctx, cx, cy, u, 5.6);
    const outline = '#111923';
    const steel = isHovered ? '#b1beca' : '#7f91a2';

    if (type === 'coal') {
      // Głowica szybu i stalowa wieża wyciągowa.
      beam(-4.7, -1, -4, -9.3, 1.5, outline);
      beam(0.3, -1, -0.4, -9.3, 1.6, outline);
      beam(-4, -8, 0, -2, 0.9, steel);
      beam(-0.5, -8, -4.4, -2, 0.9, steel);
      face('#9d6971', [[-5.4, -10], [-4, -11.5], [1.5, -11.5], [0.2, -10]]);
      px(-5.4, -10, 5.6, 2.2, '#65454a');
      face('#402d34', [[0.2, -10], [1.5, -11.5], [1.5, -9.3], [0.2, -7.8]]);
      px(-3.2, -9.6, 1.7, 1.4, '#263743');
      px(-2.9, -9.4, 0.8, 0.8, '#d1dae0');
      px(-5.2, -2.6, 5.5, 2.9, outline);
      px(-4.7, -2.4, 4.4, 0.8, '#536575');

      // Kanciasta hałda z jaśniejszą, oświetloną skarpą.
      face('#19232b', [[-1.1, 0.3], [0.4, -2], [1.8, -2.3], [3.1, -4.1], [4.7, -3.5], [6.4, 0.1]]);
      face('#3b4854', [[-0.2, -0.2], [1.8, -2.3], [3.1, -4.1], [4.1, -3.8], [2.8, -0.8]]);
      px(3.7, -2, 1, 0.8, '#67737d');
    } else if (type === 'gold') {
      // Skała i drewniane obramowanie wejścia do sztolni.
      face('#3d3531', [[-6.2, 0.4], [-6.2, -3], [-4.2, -6.9], [-1.6, -8], [1.8, -7.3], [4.2, -5], [5, 0.2]]);
      face('#a48b6a', [[-5.9, -2.9], [-4.2, -6.9], [-1.6, -8], [1.8, -7.3], [0.2, -5.7], [-3.8, -5.3]]);
      face('#766353', [[-5.9, -2.9], [-3.8, -5.3], [0.2, -5.7], [2, -3.6], [2, 0.1], [-5.9, 0.2]]);
      px(-4.5, -3.8, 5.4, 4.1, '#51392e');
      px(-3.4, -3.8, 3.4, 4.1, '#12141a');
      px(-2.8, -4.7, 2.4, 1.4, '#12141a');
      px(-4.7, -4.8, 0.9, 5, '#c08e60');
      px(0.3, -4.8, 0.8, 5, '#a2704f');
      px(-4.8, -4.8, 5.9, 1, '#d0a071');

      face('#b7852f', [[1.9, 0.2], [2.2, -1.9], [3.8, -2.7], [4.5, -0.7], [5.2, -1.5], [6.4, -0.8], [6.4, 0.3]]);
      face('#ffd76a', [[2.2, -1.9], [3.8, -2.7], [4.5, -0.7], [3, -0.5]]);
      px(5, -1.2, 1.1, 0.9, '#f7c556');
      const shine = Math.max(0, Math.sin(animTimeSec * 2.9 + cx * 0.03)) ** 6;
      if (shine > 0.1 || isHovered) {
        const alpha = Math.max(shine * 0.75, isHovered ? 0.42 : 0);
        const glint = `rgba(255, 246, 191, ${alpha.toFixed(2)})`;
        px(2.7, -2.6, 2.5, 0.6, glint);
        px(3.6, -3.5, 0.6, 2.4, glint);
      }
    } else if (type === 'oil') {
      // Zwężana czarna kratownica z krzyżulcami.
      beam(-4.9, 0, -2.6, -11.1, 1.6, outline);
      beam(1.6, 0, -0.5, -11.1, 1.6, outline);
      beam(-1.8, -11.5, -4, 0, 0.7, '#526474');
      beam(-4.3, -0.5, 0.5, -4.4, 0.9, '#273543');
      beam(0.6, -0.5, -3.6, -4.4, 0.9, '#273543');
      beam(-3.7, -4.6, -0.1, -8.1, 0.9, '#273543');
      beam(0, -4.6, -3, -8.1, 0.9, '#273543');
      px(-4.2, -5, 5.2, 0.8, steel);
      px(-3.7, -8.4, 4.4, 0.7, '#526474');
      px(-3.1, -11.9, 3.1, 1.4, outline);
      px(-2.8, -11.8, 2.4, 0.7, steel);

      // Zbiornik z zaokrąglonym wiekiem i zacienioną prawą stroną.
      px(2, -3.3, 4.7, 3.8, outline);
      px(2.4, -3.1, 3.9, 2.9, '#84939b');
      px(5.3, -3.1, 1, 2.9, '#536572');
      ctx.fillStyle = '#c3cfd1';
      ctx.beginPath();
      ctx.ellipse(cx + 4.4 * u, cy - 3.1 * u, 2 * u, 0.9 * u, 0, 0, Math.PI * 2);
      ctx.fill();
      px(3.8, -3.8, 1.1, 0.8, '#526474');
    }

    const flagX = Math.round(cx + 5.7 * u);
    const flagY = Math.round(cy - 0.6 * u);
    drawAnimatedPennant(ctx, flagX, flagY, Math.max(1, u * 0.68), ownerColor, animTimeSec);
  } catch (error) {
    console.error('Nie udało się narysować budynku złoża.', error);
  } finally {
    ctx.restore();
  }
}

/**
 * Rysuje małą flagę obok nazwy państwa.
 */
export function drawNationFlag25D(ctx, x, y, flagColors = ['#3b82f6', '#f8fafc', '#1d4ed8'], playerFlag) {
  const w = 14;
  const h = 9;
  const rx = Math.round(x);
  const ry = Math.round(y);
  ctx.save();
  ctx.fillStyle = '#0c1520';
  ctx.fillRect(rx - 1, ry - 1, w + 2, h + 2);
  if (playerFlag !== undefined) {
    try {
      paintPlayerFlag(ctx, rx, ry, w, h, playerFlag);
      ctx.restore();
      return;
    } catch {
      // W razie błędu rysowania użyj dotychczasowej flagi paskowej.
    }
  }
  ctx.fillStyle = flagColors[0] || '#3b82f6';
  ctx.fillRect(rx, ry, w, 3);
  ctx.fillStyle = flagColors[1] || '#f8fafc';
  ctx.fillRect(rx, ry + 3, w, 3);
  ctx.fillStyle = flagColors[2] || '#1d4ed8';
  ctx.fillRect(rx, ry + 6, w, 3);
  ctx.restore();
}

/**
 * Rysuje przyjazny znacznik sojuszu (uścisk dłoni / zielono-złoty medalion) na granicy sojuszników.
 */
export function drawHandshakeBadge25D(ctx, cx, cy) {
  const x = Math.round(cx);
  const y = Math.round(cy);
  ctx.save();
  ctx.beginPath();
  ctx.arc(x, y, 11, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(13, 38, 32, 0.94)';
  ctx.fill();
  ctx.lineWidth = 1.8;
  ctx.strokeStyle = '#4ade80';
  ctx.stroke();

  // Prosta, ostra ikona uścisku dłoni (dwie splecione dłonie)
  ctx.strokeStyle = '#fde68a';
  ctx.lineWidth = 1.7;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  ctx.moveTo(x - 6, y - 1);
  ctx.lineTo(x - 2, y + 3);
  ctx.lineTo(x + 2, y + 1);
  ctx.lineTo(x + 6, y - 1);
  ctx.moveTo(x - 4, y - 3);
  ctx.lineTo(x, y);
  ctx.lineTo(x + 4, y - 3);
  ctx.stroke();
  ctx.restore();
}

/**
 * Główny punkt rysowania ikonicznego budynku 2.5D Stolicy / Zabytku z cokołem i mikro-animacjami.
 *
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} cx
 * @param {number} cy
 * @param {number} u - rozmiar jednostki pikselowej (1..4)
 * @param {string} modelType
 * @param {boolean} isHovered
 * @param {{
 *   animTimeSec?: number,
 *   ownerColor?: string,
 *   isPlayerCapital?: boolean,
 *   showGoldAura?: boolean,
 * }} [options]
 */
export function drawLandmark25D(ctx, cx, cy, u, modelType, isHovered = false, options = {}) {
  const animTimeSec = options.animTimeSec || 0;
  const ownerColor = options.ownerColor || '#526478';
  const isPlayerCapital = Boolean(options.isPlayerCapital);
  const showGoldAura = isPlayerCapital || Boolean(options.showGoldAura);
  const showGrandCityAura = !showGoldAura && Boolean(options.showGrandCityAura);

  if (showGoldAura) {
    drawCapitalGoldAura(ctx, cx, cy, u, animTimeSec, isPlayerCapital);
  } else if (showGrandCityAura) {
    drawGrandCitySilverBlueAura(ctx, cx, cy, u, animTimeSec);
  }

  drawStonePlinth(ctx, cx, cy, u, isPlayerCapital ? 7.8 : 6.8, isPlayerCapital);

  const heightUnits = drawLandmarkBody(ctx, cx, cy, u, modelType, isHovered);

  // Pulsujące czerwone światełko na iglicach wysokich wież
  if (TALL_BEACON_MODELS.has(modelType)) {
    drawTowerBeacon(ctx, cx, Math.round(cy - heightUnits * u), u, animTimeSec);
  }

  // Delikatnie powiewająca chorągiewka właściciela (przy postumencie z prawej)
  drawAnimatedPennant(
    ctx,
    Math.round(cx + 5.5 * u),
    Math.round(cy + 0.5 * u),
    Math.max(1, u * 0.85),
    ownerColor,
    animTimeSec
  );

  // Złota korona dla aktywnej Stolicy Gracza
  if (isPlayerCapital) {
    drawCrownIcon25D(ctx, cx, Math.round(cy - heightUnits * u - Math.max(7, u * 4.5)), Math.max(0.75, u * 0.45));
  }

  return heightUnits;
}

function drawLandmarkBody(ctx, cx, cy, u, modelType, isHovered = false) {
  const px = (dx, dy, w, h, color) => {
    ctx.fillStyle = color;
    ctx.fillRect(
      Math.round(cx + dx * u),
      Math.round(cy + dy * u),
      Math.round(w * u),
      Math.round(h * u)
    );
  };

  // Standardowy ukośny cień rzucany pod kątem w prawo-dół
  const drawShadow = (spreadW = 8, spreadH = 4) => {
    ctx.fillStyle = 'rgba(10, 18, 28, 0.42)';
    ctx.beginPath();
    ctx.moveTo(Math.round(cx - 3 * u), Math.round(cy + 1 * u));
    ctx.lineTo(Math.round(cx + 3 * u), Math.round(cy - 1 * u));
    ctx.lineTo(Math.round(cx + (3 + spreadW) * u), Math.round(cy + (spreadH - 1) * u));
    ctx.lineTo(Math.round(cx + (spreadW - 3) * u), Math.round(cy + (spreadH + 1) * u));
    ctx.closePath();
    ctx.fill();
  };

  const outline = '#121b25';
  const hi = isHovered ? '#fff4c2' : null;

  switch (modelType) {
    case 'eiffel': {
      // Wieża Eiffla (Paryż)
      drawShadow(10, 4);
      px(-5, -2, 10, 4, outline);
      px(-4, -1, 3, 2, '#9a7e64');
      px(1, -1, 3, 2, '#695341');
      // Łuk dolny + 1. piętro
      px(-4, -5, 8, 3, outline);
      px(-3, -4, 2, 2, '#b89b7f');
      px(1, -4, 2, 2, '#7d6551');
      px(-3, -5, 6, 1, hi || '#d9bfa3');
      // 2. piętro + zwężający się trzon
      px(-3, -9, 6, 4, outline);
      px(-2, -8, 2, 3, '#c4a688');
      px(0, -8, 2, 3, '#7b6450');
      px(-2, -9, 4, 1, hi || '#e5cba9');
      // Iglica
      px(-2, -14, 4, 5, outline);
      px(-1, -13, 1, 4, '#d9bfa3');
      px(0, -13, 1, 4, '#886f59');
      px(-1, -17, 2, 3, outline);
      px(0, -17, 1, 3, '#f0b443');
      return 17;
    }

    case 'big_ben': {
      // Big Ben (Londyn)
      drawShadow(9, 4);
      px(-4, -2, 8, 4, outline);
      px(-3, -1, 3, 2, '#d8c59e');
      px(0, -1, 3, 2, '#8b7a5a');
      // Trzon wieży
      px(-3, -10, 6, 9, outline);
      px(-2, -9, 2, 8, '#e3d1a9');
      px(0, -9, 2, 8, '#9b8763');
      // Tarcza zegara
      px(-2, -9, 3, 3, hi || '#fffaf0');
      px(-1, -8, 1, 1, '#1a2634');
      // Ciemny gotycki dach + złota iglica
      px(-3, -12, 6, 2, outline);
      px(-2, -12, 2, 2, '#3d5061');
      px(0, -12, 2, 2, '#24323f');
      px(-2, -15, 4, 3, outline);
      px(-1, -14, 1, 2, '#4b6175');
      px(0, -14, 1, 2, '#2a3947');
      px(0, -17, 1, 2, '#f0b443');
      return 17;
    }

    case 'pkin': {
      // Pałac Kultury i Nauki (Warszawa)
      drawShadow(10, 4);
      // Szeroka schodkowa podstawa
      px(-6, -3, 12, 5, outline);
      px(-5, -2, 6, 3, '#e5dfd1');
      px(1, -2, 4, 3, '#979184');
      px(-5, -3, 10, 1, hi || '#faf5ea');
      // Środkowy taras
      px(-4, -7, 8, 4, outline);
      px(-3, -6, 3, 3, '#ece6d8');
      px(0, -6, 3, 3, '#9b9588');
      px(-3, -7, 6, 1, '#ffffff');
      // Wieża zegarowa
      px(-3, -12, 6, 5, outline);
      px(-2, -11, 2, 4, '#f0eadc');
      px(0, -11, 2, 4, '#a29b8d');
      px(-1, -10, 2, 2, '#fff8d6');
      // Smukła iglica PKiN
      px(-1, -17, 2, 5, outline);
      px(0, -17, 1, 5, hi || '#f0b443');
      return 17;
    }

    case 'brandenburg': {
      // Brama Brandenburska (Berlin)
      drawShadow(8, 3);
      px(-6, -2, 12, 4, outline);
      px(-5, -1, 10, 2, '#b9ab92');
      // Kolumnada
      px(-6, -8, 12, 6, outline);
      px(-5, -7, 1, 5, '#e8dcc4');
      px(-3, -7, 1, 5, '#e8dcc4');
      px(-1, -7, 1, 5, '#e8dcc4');
      px(1, -7, 1, 5, '#c8baa0');
      px(3, -7, 1, 5, '#a89a82');
      px(4, -7, 1, 5, '#8c7e68');
      // Belkowanie + attyka
      px(-6, -10, 12, 3, outline);
      px(-5, -9, 6, 2, hi || '#f2e7d0');
      px(1, -9, 4, 2, '#b3a388');
      // Kwadryga z brązu na szczycie
      px(-2, -12, 4, 2, outline);
      px(-1, -12, 2, 2, '#5a9484');
      px(0, -13, 1, 1, '#f0b443');
      return 13;
    }

    case 'colosseum': {
      // Koloseum (Rzym)
      drawShadow(9, 4);
      px(-6, -3, 12, 5, outline);
      px(-5, -2, 6, 3, '#e2d1b3');
      px(1, -2, 4, 3, '#9a896e');
      // Piętro łuków
      px(-6, -7, 12, 4, outline);
      px(-5, -6, 6, 3, '#ead9bc');
      px(1, -6, 4, 3, '#a49276');
      // Charakterystyczne ciemne arkady
      px(-4, -5, 1, 2, '#2c2924');
      px(-2, -5, 1, 2, '#2c2924');
      px(0, -5, 1, 2, '#2c2924');
      px(2, -5, 1, 2, '#2c2924');
      // Wyższa połówka korony muru
      px(-5, -9, 7, 2, outline);
      px(-4, -8, 5, 1, hi || '#f7ead0');
      return 10;
    }

    case 'pyramids': {
      // Piramidy w Gizie (Kair)
      drawShadow(9, 4);
      // Mniejsza piramida w tle z prawej
      px(1, -5, 6, 6, outline);
      px(2, -4, 2, 4, '#d9b574');
      px(4, -4, 2, 4, '#9a7841');
      px(3, -6, 2, 2, '#ebd094');
      // Wielka Piramida (schodkowa bryła 2.5D)
      px(-6, -2, 10, 4, outline);
      px(-5, -1, 4, 2, '#ecc881');
      px(-1, -1, 4, 2, '#a88446');
      px(-5, -5, 8, 3, outline);
      px(-4, -4, 3, 2, '#f0d08d');
      px(-1, -4, 3, 2, '#b08b4c');
      px(-4, -8, 6, 3, outline);
      px(-3, -7, 2, 2, '#f5da9c');
      px(-1, -7, 2, 2, '#b89352');
      px(-2, -10, 3, 2, outline);
      px(-1, -10, 1, 2, hi || '#fff0c2');
      return 11;
    }

    case 'burj_khalifa': {
      // Burdż Chalifa (Dubaj) / Taipei 101
      drawShadow(11, 4);
      px(-4, -2, 8, 4, outline);
      px(-3, -1, 3, 2, '#9ec3db');
      px(0, -1, 3, 2, '#537691');
      px(-3, -6, 6, 4, outline);
      px(-2, -5, 2, 3, '#b8dbf0');
      px(0, -5, 2, 3, '#6389a6');
      px(-2, -11, 4, 5, outline);
      px(-1, -10, 1, 4, '#d4eefc');
      px(0, -10, 1, 4, '#7aa4c4');
      px(-1, -16, 2, 5, outline);
      px(0, -16, 1, 5, hi || '#eef9ff');
      px(0, -19, 1, 3, '#f0b443');
      return 19;
    }

    case 'capitol': {
      // Kapitol (Waszyngton)
      drawShadow(9, 4);
      // Skrzydła marmurowe
      px(-6, -4, 12, 6, outline);
      px(-5, -3, 6, 4, '#f1efe9');
      px(1, -3, 4, 4, '#aba9a1');
      px(-5, -4, 10, 1, hi || '#ffffff');
      // Biała kopuła
      px(-4, -8, 8, 4, outline);
      px(-3, -7, 3, 3, '#f8f7f2');
      px(0, -7, 3, 3, '#bdbbb2');
      px(-3, -10, 6, 2, outline);
      px(-2, -9, 4, 1, '#ffffff');
      px(-1, -12, 2, 2, outline);
      px(0, -12, 1, 2, '#f0b443');
      return 13;
    }

    case 'statue_liberty': {
      // Statua Wolności (Nowy Jork)
      drawShadow(9, 4);
      // Kamienny piedestał
      px(-4, -4, 8, 6, outline);
      px(-3, -3, 3, 4, '#cfc5b2');
      px(0, -3, 3, 4, '#877f70');
      px(-3, -4, 6, 1, '#ece4d4');
      // Turkusowy posąg z pochodnią
      px(-2, -11, 4, 7, outline);
      px(-1, -10, 1, 6, '#76cbb8');
      px(0, -10, 1, 6, '#489383');
      // Uniesione ramię + złoty płomień
      px(1, -13, 2, 4, outline);
      px(1, -12, 1, 3, '#76cbb8');
      px(1, -15, 2, 2, '#f4b942');
      px(1, -15, 1, 1, '#fff3b0');
      return 15;
    }

    case 'tokyo_tower': {
      // Tokyo Tower (Tokio) / CN Tower
      drawShadow(10, 4);
      px(-4, -2, 8, 4, outline);
      px(-3, -1, 2, 2, '#e35542');
      px(1, -1, 2, 2, '#9e3326');
      px(-3, -6, 6, 4, outline);
      px(-2, -5, 2, 3, '#f5f5f5');
      px(0, -5, 2, 3, '#b8bcc2');
      px(-2, -11, 4, 5, outline);
      px(-1, -10, 1, 4, '#eb5c49');
      px(0, -10, 1, 4, '#a63628');
      px(-1, -15, 2, 4, outline);
      px(0, -15, 1, 4, hi || '#ffffff');
      px(0, -17, 1, 2, '#f0b443');
      return 17;
    }

    case 'pagoda': {
      // Tradycyjna Pagoda / Zakazane Miasto (Pekin, Seul, Hanoi)
      drawShadow(8, 4);
      px(-5, -2, 10, 4, outline);
      px(-4, -1, 4, 2, '#d8cfb9');
      px(0, -1, 4, 2, '#8c8372');
      // 1. kondygnacja
      px(-4, -5, 8, 3, outline);
      px(-3, -4, 3, 2, '#c8483c');
      px(0, -4, 3, 2, '#872c24');
      px(-5, -6, 10, 2, outline);
      px(-4, -6, 8, 1, '#e8ae3c');
      // 2. kondygnacja
      px(-3, -9, 6, 3, outline);
      px(-2, -8, 2, 2, '#d65145');
      px(0, -8, 2, 2, '#8c2f27');
      px(-4, -10, 8, 2, outline);
      px(-3, -10, 6, 1, hi || '#f4be4c');
      // Szczyt
      px(-2, -12, 4, 2, outline);
      px(-1, -12, 2, 1, '#ffd978');
      px(0, -14, 1, 2, '#f0b443');
      return 14;
    }

    case 'taj_dome': {
      // Tadź Mahal / kopuła indyjska (Nowe Delhi, Dhaka)
      drawShadow(9, 4);
      px(-6, -3, 12, 5, outline);
      px(-5, -2, 6, 3, '#f5f2ea');
      px(1, -2, 4, 3, '#b5b0a4');
      // Minarety boczne
      px(-6, -9, 2, 6, outline);
      px(-5, -8, 1, 5, '#f2eee4');
      px(4, -9, 2, 6, outline);
      px(4, -8, 1, 5, '#b8b2a6');
      // Główna biała kopuła
      px(-4, -8, 8, 5, outline);
      px(-3, -7, 3, 4, '#ffffff');
      px(0, -7, 3, 4, '#c4bfb2');
      px(-1, -5, 2, 3, '#2d3b4a');
      px(-3, -11, 6, 3, outline);
      px(-2, -10, 2, 2, hi || '#ffffff');
      px(0, -10, 2, 2, '#d1ccc0');
      px(0, -13, 1, 2, '#f0b443');
      return 13;
    }

    case 'hagia_sophia': {
      // Hagia Sophia z minaretami (Stambuł, Ankara)
      drawShadow(9, 4);
      px(-6, -4, 12, 6, outline);
      px(-5, -3, 6, 4, '#dfad86');
      px(1, -3, 4, 4, '#9b6f4e');
      // Dwa smukłe minarety
      px(-6, -12, 2, 8, outline);
      px(-5, -11, 1, 7, '#f0dfd0');
      px(-5, -13, 1, 2, '#4a6073');
      px(4, -12, 2, 8, outline);
      px(4, -11, 1, 7, '#b5a292');
      px(4, -13, 1, 2, '#354757');
      // Wielka centralna kopuła
      px(-4, -9, 8, 5, outline);
      px(-3, -8, 3, 4, hi || '#c98863');
      px(0, -8, 3, 4, '#8a593d');
      px(-2, -10, 4, 1, '#e6ab86');
      px(0, -12, 1, 2, '#f0b443');
      return 13;
    }

    case 'saint_basil': {
      // Sobór Wasyla Błogosławionego (Moskwa)
      drawShadow(9, 4);
      px(-5, -4, 10, 6, outline);
      px(-4, -3, 4, 4, '#efe9dd');
      px(0, -3, 4, 4, '#a69f92');
      // Kolorowe kopuły cebulaste
      px(-5, -8, 3, 4, outline);
      px(-4, -7, 2, 3, '#3c9b84');
      px(2, -8, 3, 4, outline);
      px(2, -7, 2, 3, '#d95448');
      px(-3, -11, 6, 7, outline);
      px(-2, -10, 2, 6, '#e86846');
      px(0, -10, 2, 6, '#b0422b');
      px(-2, -13, 4, 2, outline);
      px(-1, -13, 2, 2, hi || '#f5c44e');
      px(0, -15, 1, 2, '#ffe082');
      return 15;
    }

    case 'sydney_opera': {
      // Opera w Sydney
      drawShadow(9, 3);
      px(-6, -2, 12, 4, outline);
      px(-5, -1, 6, 2, '#b9b4aa');
      px(1, -1, 4, 2, '#7a766e');
      // Muszle żagli
      px(-5, -6, 5, 4, outline);
      px(-4, -5, 3, 3, '#ffffff');
      px(-3, -7, 2, 2, '#eef2f5');
      px(-1, -9, 6, 7, outline);
      px(0, -8, 3, 6, hi || '#ffffff');
      px(3, -7, 1, 5, '#c5cdd6');
      px(1, -10, 2, 2, '#ffffff');
      px(3, -6, 3, 4, outline);
      px(4, -5, 1, 3, '#dce3ea');
      return 11;
    }

    case 'parthenon': {
      // Partenon / antyczna świątynia (Ateny, Petra, Akropol)
      drawShadow(8, 3);
      px(-6, -2, 12, 4, outline);
      px(-5, -1, 10, 2, '#ddd6c7');
      px(-5, -7, 10, 5, outline);
      px(-4, -6, 1, 4, '#f5efe2');
      px(-2, -6, 1, 4, '#f5efe2');
      px(0, -6, 1, 4, '#e2dac9');
      px(2, -6, 1, 4, '#c7beac');
      px(4, -6, 1, 4, '#aba18f');
      // Tympanon trójkątny
      px(-6, -9, 12, 2, outline);
      px(-5, -8, 10, 1, hi || '#fffaf0');
      px(-4, -10, 8, 1, '#efe7d6');
      px(-2, -11, 4, 1, '#ffffff');
      return 12;
    }

    case 'cathedral_modern': {
      // Katedra w Brasílii
      drawShadow(8, 4);
      px(-5, -3, 10, 5, outline);
      px(-4, -2, 4, 3, '#e8eef2');
      px(0, -2, 4, 3, '#97a7b5');
      // Łukowe żebra + błękitne witraże
      px(-4, -8, 8, 5, outline);
      px(-3, -7, 6, 4, '#4c96cc');
      px(-3, -8, 1, 6, hi || '#ffffff');
      px(0, -8, 1, 6, '#ffffff');
      px(2, -8, 1, 6, '#cfdbe6');
      px(-5, -10, 10, 2, outline);
      px(-4, -10, 2, 1, '#ffffff');
      px(2, -10, 2, 1, '#d2dde6');
      px(0, -12, 1, 2, '#f0b443');
      return 12;
    }

    case 'christ_monument': {
      // Pomnik Chrystusa Odkupiciela (Rio de Janeiro)
      drawShadow(9, 4);
      // Skała Corcovado + cokół
      px(-4, -4, 8, 6, outline);
      px(-3, -3, 3, 4, '#6e7b70');
      px(0, -3, 3, 4, '#475249');
      // Sylwetka posągu z rozpostartymi ramionami
      px(-2, -12, 4, 8, outline);
      px(-1, -11, 1, 7, hi || '#f5f2e9');
      px(0, -11, 1, 7, '#bdb9ad');
      // Rozpostarte ramiona
      px(-6, -11, 12, 3, outline);
      px(-5, -10, 5, 1, hi || '#ffffff');
      px(0, -10, 5, 1, '#cbc6b8');
      px(-1, -13, 2, 2, '#ffffff');
      return 13;
    }

    case 'aztec_pyramid': {
      // Piramida schodkowa mezoamerykańska (Meksyk, Chichén Itzá, Machu Picchu)
      drawShadow(9, 4);
      px(-6, -2, 12, 4, outline);
      px(-5, -1, 5, 2, '#c8b89a');
      px(0, -1, 5, 2, '#82745c');
      px(-5, -5, 10, 3, outline);
      px(-4, -4, 4, 2, '#d6c6a7');
      px(0, -4, 4, 2, '#8d7f66');
      px(-4, -8, 8, 3, outline);
      px(-3, -7, 3, 2, '#e2d2b3');
      px(0, -7, 3, 2, '#998b70');
      // Centralne schody
      px(-1, -8, 2, 7, '#6b604d');
      // Świątynia na szczycie
      px(-3, -11, 6, 3, outline);
      px(-2, -10, 2, 2, hi || '#efe1c4');
      px(0, -10, 2, 2, '#a69679');
      return 12;
    }

    case 'cathedral_euro': {
      // Europejska katedra gotycka z dwiema wieżami (Praga, Kolonia, Sagrada, Amsterdam)
      drawShadow(9, 4);
      px(-5, -4, 10, 6, outline);
      px(-4, -3, 5, 4, '#d9cfc0');
      px(1, -3, 3, 4, '#8d8476');
      // Dwie wieże
      px(-5, -11, 4, 7, outline);
      px(-4, -10, 2, 6, '#e6ddce');
      px(-2, -10, 1, 6, '#968c7e');
      px(1, -11, 4, 7, outline);
      px(2, -10, 1, 6, '#d6ccbc');
      px(3, -10, 1, 6, '#877e70');
      // Szpiczaste dachy łupkowe
      px(-4, -14, 2, 3, '#4f6578');
      px(2, -14, 2, 3, '#394b5c');
      px(-1, -6, 2, 2, hi || '#f0b443');
      return 14;
    }

    case 'palace_castle': {
      // Zamek / Pałac europejski (Madryt, Wiedeń, Wawel, Bukareszt)
      drawShadow(9, 4);
      px(-6, -5, 12, 7, outline);
      px(-5, -4, 6, 5, '#e8d8bc');
      px(1, -4, 4, 5, '#a19178');
      px(-5, -5, 10, 1, hi || '#fff5e0');
      // Czerwone / dachówkowe dachy i baszty narożne
      px(-6, -9, 4, 4, outline);
      px(-5, -8, 2, 3, '#c85b4a');
      px(2, -9, 4, 4, outline);
      px(3, -8, 2, 3, '#963f32');
      px(-2, -10, 4, 5, outline);
      px(-1, -9, 2, 4, '#d96957');
      px(0, -12, 1, 2, '#f0b443');
      return 12;
    }

    case 'islamic_dome': {
      // Bliskowschodnia kopuła turkusowa (Teheran, Bagdad, Rabat, Algier, Maskat)
      drawShadow(8, 4);
      px(-5, -4, 10, 6, outline);
      px(-4, -3, 5, 4, '#e6d3b1');
      px(1, -3, 3, 4, '#9e8d70');
      px(-1, -3, 2, 3, '#253545');
      // Turkusowa kopuła
      px(-4, -9, 8, 5, outline);
      px(-3, -8, 3, 4, hi || '#4db6ac');
      px(0, -8, 3, 4, '#2c7d75');
      px(-2, -10, 4, 1, '#7cd4cb');
      px(0, -12, 1, 2, '#f0b443');
      return 12;
    }

    case 'golden_dome': {
      // Złota Kopuła (Jerozolima, Złota Świątynia)
      drawShadow(8, 4);
      px(-5, -4, 10, 6, outline);
      px(-4, -3, 5, 4, '#5a88ad');
      px(1, -3, 3, 4, '#365873');
      px(-4, -9, 8, 5, outline);
      px(-3, -8, 3, 4, hi || '#f5c249');
      px(0, -8, 3, 4, '#ba8822');
      px(-2, -10, 4, 1, '#ffe38a');
      px(0, -12, 1, 2, '#fff5cc');
      return 12;
    }

    case 'arabian_spire': {
      // Wieża Arabska / Kingdom Centre (Rijad, Kuwejt)
      drawShadow(9, 4);
      px(-4, -2, 8, 4, outline);
      px(-3, -1, 3, 2, '#c8d6e0');
      px(0, -1, 3, 2, '#7b8e9c');
      px(-3, -12, 6, 10, outline);
      px(-2, -11, 2, 9, '#dce8f0');
      px(0, -11, 2, 9, '#8aa0b0');
      // Charakterystyczne okno nieba u szczytu
      px(-1, -13, 2, 3, '#132436');
      px(-3, -15, 6, 3, outline);
      px(-2, -14, 1, 2, hi || '#f0f7fc');
      px(1, -14, 1, 2, '#9eb4c4');
      px(-2, -15, 4, 1, '#f0b443');
      return 15;
    }

    case 'twin_towers': {
      // Bliźniacze Wieże (Kuala Lumpur / Caracas)
      drawShadow(9, 4);
      px(-5, -13, 4, 15, outline);
      px(-4, -12, 1, 13, '#d7e6f0');
      px(-3, -12, 1, 13, '#7b93a6');
      px(1, -13, 4, 15, outline);
      px(2, -12, 1, 13, '#d7e6f0');
      px(3, -12, 1, 13, '#7b93a6');
      // Mostek łączący (skybridge)
      px(-2, -7, 4, 2, hi || '#f0b443');
      px(-3, -16, 1, 3, '#ffffff');
      px(2, -16, 1, 3, '#ffffff');
      return 16;
    }

    case 'modern_tower': {
      // Nowoczesny przeszklony wieżowiec
      drawShadow(9, 4);
      px(-4, -13, 8, 15, outline);
      px(-3, -12, 3, 13, '#8fb8d6');
      px(0, -12, 3, 13, '#4c708c');
      // Paski okien
      px(-2, -10, 1, 9, '#cde8fa');
      px(1, -10, 1, 9, '#6c92b0');
      px(-3, -13, 6, 1, hi || '#e5f4ff');
      px(0, -15, 1, 2, '#f0b443');
      return 15;
    }

    case 'gothic_parliament': {
      // Neogotycki Parlament (Ottawa, Budapeszt)
      drawShadow(9, 4);
      px(-6, -4, 12, 6, outline);
      px(-5, -3, 6, 4, '#e3d5be');
      px(1, -3, 4, 4, '#9a8c76');
      // Miedziany / karminowy dach + wieża zegarowa
      px(-5, -6, 10, 2, '#4d9483');
      px(-2, -12, 4, 8, outline);
      px(-1, -11, 1, 7, '#efe3ce');
      px(0, -11, 1, 7, '#a39580');
      px(-1, -14, 2, 2, hi || '#5bb39f');
      px(0, -16, 1, 2, '#f0b443');
      return 16;
    }

    case 'nordic_spire': {
      // Nordycka wieża / ratusz z zieloną iglicą (Sztokholm, Oslo, Helsinki)
      drawShadow(8, 4);
      px(-4, -3, 8, 5, outline);
      px(-3, -2, 3, 3, '#c46c56');
      px(0, -2, 3, 3, '#854233');
      px(-3, -10, 6, 8, outline);
      px(-2, -9, 2, 7, '#d17862');
      px(0, -9, 2, 7, '#8f4939');
      px(-2, -14, 4, 4, outline);
      px(-1, -13, 2, 3, hi || '#57ab97');
      px(0, -16, 1, 2, '#f0b443');
      return 16;
    }

    case 'onion_dome': {
      // Cerkiew ze złotymi kopułami (Kijów, Sofia)
      drawShadow(8, 4);
      px(-5, -5, 10, 7, outline);
      px(-4, -4, 5, 5, '#f2eee4');
      px(1, -4, 3, 5, '#aba59a');
      // Boczne zielone/złote kopułki
      px(-4, -8, 2, 3, '#4f9c7e');
      px(2, -8, 2, 3, '#37735c');
      // Centralna złota kopuła
      px(-3, -11, 6, 6, outline);
      px(-2, -10, 2, 5, hi || '#f5c249');
      px(0, -10, 2, 5, '#bd8c22');
      px(0, -14, 1, 3, '#ffe28a');
      return 14;
    }

    case 'asian_temple': {
      // Złota stupa / świątynia Azji Płd-Wsch (Bangkok, Katmandu, Rangun, Dżakarta)
      drawShadow(8, 4);
      px(-5, -3, 10, 5, outline);
      px(-4, -2, 4, 3, '#f0e7d5');
      px(0, -2, 4, 3, '#a69c8a');
      px(-4, -6, 8, 3, outline);
      px(-3, -5, 3, 2, '#e6b13e');
      px(0, -5, 3, 2, '#a67b20');
      px(-3, -10, 6, 4, outline);
      px(-2, -9, 2, 3, hi || '#f5c651');
      px(0, -9, 2, 3, '#b58824');
      px(-1, -15, 2, 5, outline);
      px(0, -15, 1, 5, '#ffe17d');
      return 15;
    }

    case 'obelisk_plaza': {
      // Obelisk na placu (Buenos Aires, Santiago, Montevideo, Piza)
      drawShadow(9, 4);
      px(-4, -2, 8, 4, outline);
      px(-3, -1, 3, 2, '#cfd6db');
      px(0, -1, 3, 2, '#869099');
      px(-2, -14, 4, 12, outline);
      px(-1, -13, 1, 11, hi || '#f4f7fa');
      px(0, -13, 1, 11, '#aeb8c2');
      px(-1, -16, 2, 2, '#ffffff');
      return 16;
    }

    case 'colonial_fort': {
      // Bastion / wieża kolonialna (Lizbona, Lima, Hawana, Luanda)
      drawShadow(8, 4);
      px(-5, -5, 10, 7, outline);
      px(-4, -4, 5, 5, '#e8cfa6');
      px(1, -4, 3, 5, '#a18965');
      px(-4, -5, 8, 1, hi || '#fff0d1');
      // Wieżyczka strażnicza
      px(-2, -10, 5, 5, outline);
      px(-1, -9, 2, 4, '#f0dbb6');
      px(1, -9, 1, 4, '#a68f6b');
      px(-2, -11, 5, 1, '#c95c48');
      px(0, -13, 1, 2, '#f0b443');
      return 13;
    }

    case 'bridge_gate': {
      // Most Wiszący / Złota Brama (San Francisco)
      drawShadow(8, 3);
      px(-6, -4, 12, 2, outline);
      px(-5, -4, 10, 1, '#d45842');
      // Dwa pylony
      px(-5, -12, 3, 12, outline);
      px(-4, -11, 1, 11, hi || '#eb6249');
      px(2, -12, 3, 12, outline);
      px(3, -11, 1, 11, '#c24732');
      // Liny nośne
      px(-3, -10, 6, 1, '#f0947d');
      px(-2, -8, 4, 1, '#f0947d');
      return 12;
    }

    case 'stone_circle': {
      // Krąg Kamienny / Megality (Stonehenge, Wielkie Zimbabwe)
      drawShadow(8, 3);
      px(-6, -7, 12, 9, outline);
      px(-5, -6, 2, 7, '#a8b0b5');
      px(0, -6, 2, 7, '#949ca1');
      px(3, -6, 2, 7, '#757d82');
      // Nadproża
      px(-5, -8, 5, 2, hi || '#c7cfd4');
      px(1, -8, 4, 2, '#8b9499');
      return 9;
    }

    case 'african_citadel': {
      // Afrykańska cytadela z gliny i piaskowca (Lagos, Addis Abeba, Akra)
      drawShadow(9, 4);
      px(-6, -4, 12, 6, outline);
      px(-5, -3, 6, 4, '#d99a64');
      px(1, -3, 4, 4, '#945f36');
      px(-5, -4, 10, 1, hi || '#f2bc85');
      // Trzy schodkowe baszty z drewnianymi belkami
      px(-5, -9, 4, 5, outline);
      px(-4, -8, 2, 4, '#e3a56f');
      px(-2, -8, 1, 4, '#9b6439');
      px(1, -9, 4, 5, outline);
      px(2, -8, 1, 4, '#d69760');
      px(3, -8, 1, 4, '#8c5830');
      px(-2, -12, 4, 8, outline);
      px(-1, -11, 2, 7, '#eab17a');
      px(1, -11, 1, 7, '#9e683b');
      // Dekoracyjne belki i złoty szczyt
      px(-3, -6, 6, 1, '#543520');
      px(0, -14, 1, 2, '#f0b443');
      return 14;
    }

    case 'spire_tower': {
      // Nowoczesna biała wieża obserwacyjna z kulą / iglicą (Astana, Nairobi, Doha, Singapur, Baku)
      drawShadow(10, 4);
      px(-4, -2, 8, 4, outline);
      px(-3, -1, 3, 2, '#d5dee6');
      px(0, -1, 3, 2, '#8494a3');
      // Smukły biały trzon z żebrami
      px(-2, -11, 4, 9, outline);
      px(-1, -10, 1, 8, '#f0f5fa');
      px(0, -10, 1, 8, '#9eb0bf');
      // Złota kula / korona tarasu widokowego
      px(-3, -14, 6, 4, outline);
      px(-2, -13, 2, 2, hi || '#ffd76e');
      px(0, -13, 2, 2, '#c99326');
      px(-1, -17, 2, 3, outline);
      px(0, -17, 1, 3, '#ffffff');
      return 17;
    }

    case 'steppe_mausoleum': {
      // Monumentalna brama i złoto-błękitna kopuła Azji Środkowej (Taszkent, Teheran, Islamabad, Chartum)
      drawShadow(9, 4);
      px(-6, -5, 12, 7, outline);
      px(-5, -4, 6, 5, '#e6cfa8');
      px(1, -4, 4, 5, '#9e8968');
      // Bogaty łuk wejściowy (pisztak)
      px(-3, -8, 6, 6, outline);
      px(-2, -7, 4, 5, '#3b7da8');
      px(-1, -5, 2, 4, '#1b3145');
      // Żebrowana turkusowo-złota kopuła
      px(-4, -11, 8, 4, outline);
      px(-3, -10, 3, 3, hi || '#3ab5c2');
      px(0, -10, 3, 3, '#227c87');
      px(-2, -12, 4, 1, '#f4c353');
      px(0, -14, 1, 2, '#ffe082');
      return 14;
    }

    case 'tropical_spire': {
      // Jasna kolonialno-tropikalna wieża z tarasami i terakotowym dachem (Kinszasa, Manila, Luanda, Panama)
      drawShadow(9, 4);
      px(-5, -4, 10, 6, outline);
      px(-4, -3, 5, 4, '#f0e7d6');
      px(1, -3, 3, 4, '#a69c8b');
      // Kolumnowa galeria + wieża
      px(-3, -11, 6, 7, outline);
      px(-2, -10, 2, 6, '#f7efe0');
      px(0, -10, 2, 6, '#b0a695');
      px(-2, -8, 4, 1, '#3b8c80');
      px(-4, -12, 8, 2, outline);
      px(-3, -12, 6, 1, hi || '#d9694c');
      px(-2, -14, 4, 2, '#c25136');
      px(0, -16, 1, 2, '#f0b443');
      return 16;
    }

    case 'fortress_citadel':
    default: {
      // Klasyczna cytadela 2.5D
      drawShadow(8, 4);
      px(-4, -3, 9, 5, outline);
      px(-3, -2, 4, 3, '#d7cebc');
      px(1, -2, 3, 3, '#726b5f');
      px(-3, -3, 7, 1, '#f4ede0');
      px(-3, -9, 7, 7, outline);
      px(-2, -8, 3, 6, '#ebe3d2');
      px(1, -8, 2, 6, '#847c6e');
      px(-1, -6, 1, 2, '#223346');
      px(-3, -10, 7, 2, outline);
      px(-2, -9, 5, 1, hi || '#fff9ea');
      px(-2, -10, 2, 1, '#f0b443');
      px(1, -10, 2, 1, '#b87f1e');
      px(0, -12, 1, 2, '#f0b443');
      px(1, -12, 2, 1, '#e15b46');
      return 12;
    }
  }
}
