#!/usr/bin/env node
/**
 * Manhunt v2 — générateur d'icônes et d'écrans de démarrage.
 *
 * Source de vérité : le mark tactique unifié « Réticule · Boussole · Radar »
 * aligné à 100 % avec src/components/BrandMark.tsx (aucune police, aucun filtre SVG
 * pour un rendu déterministe avec librsvg/sharp).
 *
 * Le balayage phosphoré traîne STRICTEMENT en sens anti-horaire derrière l'aiguille
 * lumineuse de tête (figé à θ = 52° NE, 4 tranches de décroissance angulaire).
 *
 * Usage : node scripts/generate-icons.mjs   (ou npm run icons)
 */
import sharp from 'sharp';
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const BG = '#080b10';
const SCOPE_BG = '#070c13';
const ORANGE = '#ff5a1f';
const ORANGE_BRIGHT = '#ff7a47';
const CYAN = '#35e0ff';
const CYAN_BRIGHT = '#9ef3ff';
const WHITE = '#f4f6fa';

const exists = async (p) => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

function polar(r, degClockwiseFromTop) {
  const rad = (degClockwiseFromTop * Math.PI) / 180;
  return [+(r * Math.sin(rad)).toFixed(2), +(-r * Math.cos(rad)).toFixed(2)];
}

function sectorPath(r, startDeg, endDeg) {
  const [x0, y0] = polar(r, startDeg);
  const [x1, y1] = polar(r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M 0 0 L ${x0} ${y0} A ${r} ${r} 0 ${largeArc} 1 ${x1} ${y1} Z`;
}

function arcPath(r, startDeg, endDeg) {
  const [x0, y0] = polar(r, startDeg);
  const [x1, y1] = polar(r, endDeg);
  const largeArc = endDeg - startDeg > 180 ? 1 : 0;
  return `M ${x0} ${y0} A ${r} ${r} 0 ${largeArc} 1 ${x1} ${y1}`;
}

function quadrantBezel(r, strokeWidth) {
  const arcs = [
    arcPath(r, 13, 77),
    arcPath(r, 103, 167),
    arcPath(r, 193, 257),
    arcPath(r, 283, 347),
  ];
  return `<g fill="none" stroke="${ORANGE}" stroke-width="${strokeWidth}" stroke-linecap="round">${arcs
    .map((d) => `<path d="${d}"/>`)
    .join('')}</g>`;
}

function defs(p) {
  const [nx, ny] = polar(355, 52);
  return `
  <defs>
    <radialGradient id="${p}bgGlow" cx="50%" cy="46%" r="62%">
      <stop offset="0" stop-color="#122334"/>
      <stop offset="0.54" stop-color="#0b111a"/>
      <stop offset="1" stop-color="${BG}"/>
    </radialGradient>
    <radialGradient id="${p}coreGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0" stop-color="${ORANGE_BRIGHT}" stop-opacity="0.92"/>
      <stop offset="0.65" stop-color="${ORANGE}" stop-opacity="0.32"/>
      <stop offset="1" stop-color="${ORANGE}" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="${p}needle" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${nx}" y2="${ny}">
      <stop offset="0" stop-color="${CYAN}" stop-opacity="0.45"/>
      <stop offset="0.65" stop-color="${CYAN_BRIGHT}" stop-opacity="0.94"/>
      <stop offset="1" stop-color="#ebfdff" stop-opacity="1"/>
    </linearGradient>
    <clipPath id="${p}scopeClip">
      <circle cx="0" cy="0" r="355"/>
    </clipPath>
  </defs>`;
}

/**
 * Mark tactique unifié (centré en 0,0 sur une grille ±500 -> équivalent 1000x1000).
 * Correspond exactement à src/components/BrandMark.tsx.
 */
function mark(p, { sweep = true } = {}) {
  const rScope = 355;
  const leadDeg = 52;
  const [nx, ny] = polar(rScope, leadDeg);
  const [tipX, tipY] = polar(rScope - 8, leadDeg);
  const [bx, by] = polar(245, 38);
  const [hx, hy] = polar(275, 224);

  return `
  <g>
    <!-- Fond scope radar -->
    <circle cx="0" cy="0" r="${rScope}" fill="${SCOPE_BG}" fill-opacity="0.88"/>

    <!-- Anneaux concentriques -->
    <circle cx="0" cy="0" r="250" fill="none" stroke="${CYAN}" stroke-opacity="0.24" stroke-width="11" stroke-dasharray="28 36"/>
    <circle cx="0" cy="0" r="145" fill="none" stroke="${CYAN}" stroke-opacity="0.2" stroke-width="10"/>

    <!-- Réticules intérieurs -->
    <g stroke="${CYAN}" stroke-opacity="0.22" stroke-width="10" stroke-linecap="round">
      <line x1="0" y1="-345" x2="0" y2="-165"/>
      <line x1="0" y1="165" x2="0" y2="345"/>
      <line x1="-345" y1="0" x2="-165" y2="0"/>
      <line x1="165" y1="0" x2="345" y2="0"/>
    </g>

    ${
      sweep
        ? `
    <g clip-path="url(#${p}scopeClip)">
      <!-- Traînée phosphorée strictement DERRIÈRE l'aiguille de tête (leadDeg = 52°, décroissance [-20° -> 52°]) -->
      <path d="${sectorPath(rScope, leadDeg - 72, leadDeg - 48)}" fill="${CYAN}" fill-opacity="0.06"/>
      <path d="${sectorPath(rScope, leadDeg - 48, leadDeg - 28)}" fill="${CYAN}" fill-opacity="0.14"/>
      <path d="${sectorPath(rScope, leadDeg - 28, leadDeg - 11)}" fill="${CYAN}" fill-opacity="0.27"/>
      <path d="${sectorPath(rScope, leadDeg - 11, leadDeg)}" fill="${CYAN_BRIGHT}" fill-opacity="0.46"/>

      <!-- Aiguille lumineuse verrouillée sur le bord avant (52°) -->
      <line x1="0" y1="0" x2="${nx}" y2="${ny}" stroke="url(#${p}needle)" stroke-width="20" stroke-linecap="round"/>
      <circle cx="${tipX}" cy="${tipY}" r="18" fill="#ebfdff"/>

      <!-- Écho NE fraîchement balayé -->
      <circle cx="${bx}" cy="${by}" r="50" fill="${CYAN}" fill-opacity="0.22"/>
      <circle cx="${bx}" cy="${by}" r="22" fill="${CYAN_BRIGHT}"/>
    </g>`
        : ''
    }

    <!-- Écho chasseur SO -->
    <circle cx="${hx}" cy="${hy}" r="38" fill="none" stroke="${ORANGE}" stroke-width="6" stroke-opacity="0.65"/>
    <circle cx="${hx}" cy="${hy}" r="15" fill="${ORANGE}"/>

    <!-- Lunette boussole segmentée (4 quadrants géométriques explicites, identiques dans librsvg et navigateurs) -->
    ${quadrantBezel(370, 40)}

    <!-- Repères cardinaux E/S/O + chevron Nord orange -->
    <g stroke="${WHITE}" stroke-width="22" stroke-linecap="round">
      <line x1="0" y1="295" x2="0" y2="395"/>
      <line x1="-395" y1="0" x2="-295" y2="0"/>
      <line x1="295" y1="0" x2="395" y2="0"/>
    </g>
    <path d="M 0 -428 L 52 -324 L 0 -348 L -52 -324 Z" fill="${ORANGE_BRIGHT}"/>

    <!-- Noyau cible verrouillée -->
    <circle cx="0" cy="0" r="108" fill="url(#${p}coreGlow)"/>
    <circle cx="0" cy="0" r="76" fill="#090e15" fill-opacity="0.9" stroke="${ORANGE}" stroke-width="22"/>
    <circle cx="0" cy="0" r="29" fill="${WHITE}"/>
  </g>`;
}

/** Coins HUD (uniquement pour l'icône « any » / iOS, jamais pour maskable/adaptatif). */
function hudBrackets(inset = 104, len = 82, width = 14) {
  const a = inset;
  const b = inset + len;
  const c = 1024 - inset;
  const d = 1024 - inset - len;
  const paths = [
    `M ${a} ${b} V ${a} H ${b}`,
    `M ${d} ${a} H ${c} V ${b}`,
    `M ${c} ${d} V ${c} H ${d}`,
    `M ${b} ${c} H ${a} V ${d}`,
  ];
  return `<g fill="none" stroke="${ORANGE}" stroke-opacity="0.85" stroke-width="${width}" stroke-linecap="butt" stroke-linejoin="miter">${paths
    .map((dp) => `<path d="${dp}"/>`)
    .join('')}</g>`;
}

/** Icône carrée 1024 (iOS / PWA any / resource). */
function iconSvg({ p = 'a', brackets = true, scale = 0.84, glow = true } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs(p)}
  <rect width="1024" height="1024" fill="${glow ? `url(#${p}bgGlow)` : BG}"/>
  <circle cx="512" cy="512" r="478" fill="none" stroke="${CYAN}" stroke-opacity="0.08" stroke-width="2"/>
  <g transform="translate(512 512) scale(${scale})">${mark(p)}</g>
  ${brackets ? hudBrackets() : ''}
</svg>`;
}

/** Variante maskable : fond plein bord à bord, mark dans la zone sûre (80 %). */
function maskableSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs('m')}
  <rect width="1024" height="1024" fill="${BG}"/>
  <rect width="1024" height="1024" fill="url(#mbgGlow)" opacity="0.95"/>
  <g transform="translate(512 512) scale(0.76)">${mark('m')}</g>
</svg>`;
}

/** Avant-plan adaptatif Android : fond transparent, mark centré dans la zone sûre 66/108. */
function adaptiveForegroundSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs('f')}
  <g transform="translate(512 512) scale(0.68)">${mark('f')}</g>
</svg>`;
}

/** Icône ronde (legacy Android). */
function roundIconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs('r')}
  <circle cx="512" cy="512" r="512" fill="${BG}"/>
  <circle cx="512" cy="512" r="512" fill="url(#rbgGlow)"/>
  <g transform="translate(512 512) scale(0.78)">${mark('r')}</g>
</svg>`;
}

/**
 * Écran de démarrage centré (2732x2732, fond #080b10 + emblème seul au centre exact).
 * S'aligne sans saut visuel sur le StartupSplash React et l'API SplashScreen Android 12+.
 */
function splashSvg() {
  const cx = 1366;
  const cy = 1366;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="2732" height="2732" viewBox="0 0 2732 2732">
  ${defs('s')}
  <rect width="2732" height="2732" fill="${BG}"/>
  <g fill="none" stroke="${CYAN}" stroke-width="2.5">
    <circle cx="${cx}" cy="${cy}" r="540" stroke-opacity="0.06"/>
    <circle cx="${cx}" cy="${cy}" r="820" stroke-opacity="0.04"/>
    <circle cx="${cx}" cy="${cy}" r="1100" stroke-opacity="0.025"/>
  </g>
  <g transform="translate(${cx} ${cy}) scale(0.86)">${mark('s')}</g>
</svg>`;
}

/** Emblème isolé pour LaunchScreen.storyboard iOS (1024x1024 transparent, affiché à 144×144pt centré). */
function iosSplashEmblemSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs('i')}
  <g transform="translate(512 512) scale(0.92)">${mark('i')}</g>
</svg>`;
}

/** Favicon vectoriel simplifié (64x64) aligné sur BrandMark. */
function faviconSvg() {
  const [nx, ny] = polar(21, 52);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <title>Manhunt</title>
  <defs>
    <radialGradient id="fvGlow" cx="50%" cy="46%" r="62%">
      <stop offset="0" stop-color="#122334"/>
      <stop offset="1" stop-color="${BG}"/>
    </radialGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#fvGlow)"/>
  <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="13.25" fill="none" stroke="${CYAN}" stroke-opacity="0.22" stroke-width="1.5"/>
  <g transform="translate(32 32)">
    <circle r="21" fill="${SCOPE_BG}" fill-opacity="0.82"/>
    <circle r="13.5" fill="none" stroke="${CYAN}" stroke-opacity="0.24" stroke-width="1.2"/>
    <path d="${sectorPath(21, 52 - 64, 52 - 20)}" fill="${CYAN}" fill-opacity="0.16"/>
    <path d="${sectorPath(21, 52 - 20, 52)}" fill="${CYAN_BRIGHT}" fill-opacity="0.42"/>
    <line x1="0" y1="0" x2="${nx}" y2="${ny}" stroke="#eaffff" stroke-width="2" stroke-linecap="round"/>
    ${quadrantBezel(22.5, 3.6)}
    <path d="M 0 -27.5 L 3.8 -20 L 0 -21.5 L -3.8 -20 Z" fill="${ORANGE_BRIGHT}"/>
    <g stroke="${WHITE}" stroke-width="2" stroke-linecap="round">
      <line x1="0" y1="18.5" x2="0" y2="25.2"/>
      <line x1="-25.2" y1="0" x2="-18.5" y2="0"/>
      <line x1="18.5" y1="0" x2="25.2" y2="0"/>
    </g>
    <circle r="5.4" fill="#090e15" stroke="${ORANGE}" stroke-width="2.2"/>
    <circle r="2.2" fill="${WHITE}"/>
  </g>
</svg>`;
}

/* ---------- Rendu ---------- */

async function renderPng(svg, outPath, width, height = width, { opaque = false } = {}) {
  await mkdir(path.dirname(outPath), { recursive: true });
  let img = sharp(Buffer.from(svg), { density: 72 }).resize(width, height, { fit: 'fill' });
  if (opaque) img = img.flatten({ background: BG }).removeAlpha();
  await img.png({ compressionLevel: 9 }).toFile(outPath);
}

async function renderSplashPng(splash, outPath, width, height) {
  await mkdir(path.dirname(outPath), { recursive: true });
  await sharp(Buffer.from(splash), { density: 72 })
    .resize(width, height, { fit: 'cover', position: 'centre' })
    .flatten({ background: BG })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

function circleMaskSvg(size) {
  return Buffer.from(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><circle cx="${size / 2}" cy="${
      size / 2
    }" r="${size / 2}" fill="#fff"/></svg>`
  );
}

async function main() {
  const resources = path.join(ROOT, 'resources');
  const publicIcons = path.join(ROOT, 'public', 'icons');
  await mkdir(resources, { recursive: true });
  await mkdir(publicIcons, { recursive: true });

  const fullIcon = iconSvg({ p: 'a', brackets: true, scale: 0.84 });
  const maskable = maskableSvg();
  const splash = splashSvg();
  const iosEmblem = iosSplashEmblemSvg();
  const foreground = adaptiveForegroundSvg();
  const round = roundIconSvg();

  // Sources vectorielles
  await writeFile(path.join(resources, 'icon.svg'), fullIcon);
  await writeFile(path.join(resources, 'icon-maskable.svg'), maskable);
  await writeFile(path.join(resources, 'icon-foreground.svg'), foreground);
  await writeFile(path.join(resources, 'splash.svg'), splash);
  await writeFile(path.join(ROOT, 'public', 'favicon.svg'), faviconSvg());

  // Resources (Capacitor / stores)
  console.log('• resources/icon.png (1024)');
  await renderPng(fullIcon, path.join(resources, 'icon.png'), 1024, 1024, { opaque: true });
  console.log('• resources/icon-foreground.png (1024, alpha)');
  await renderPng(foreground, path.join(resources, 'icon-foreground.png'), 1024, 1024);
  console.log('• resources/splash.png + splash-dark.png (2732)');
  await renderSplashPng(splash, path.join(resources, 'splash.png'), 2732, 2732);
  await renderSplashPng(splash, path.join(resources, 'splash-dark.png'), 2732, 2732);

  // PWA
  console.log('• public/icons/*');
  await renderPng(fullIcon, path.join(publicIcons, 'icon-192.png'), 192, 192, { opaque: true });
  await renderPng(fullIcon, path.join(publicIcons, 'icon-512.png'), 512, 512, { opaque: true });
  await renderPng(maskable, path.join(publicIcons, 'maskable-512.png'), 512, 512, { opaque: true });
  await renderPng(fullIcon, path.join(publicIcons, 'apple-touch-icon.png'), 180, 180, { opaque: true });
  await renderPng(fullIcon, path.join(publicIcons, 'icon-1024.png'), 1024, 1024, { opaque: true });

  /* ---------- Android ---------- */
  const androidRes = path.join(ROOT, 'android', 'app', 'src', 'main', 'res');
  if (await exists(androidRes)) {
    console.log('• Android mipmaps + splash drawables');
    const legacy = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
    const adaptive = { mdpi: 108, hdpi: 162, xhdpi: 216, xxhdpi: 324, xxxhdpi: 432 };
    for (const [dpi, size] of Object.entries(legacy)) {
      const dir = path.join(androidRes, `mipmap-${dpi}`);
      await renderPng(fullIcon, path.join(dir, 'ic_launcher.png'), size, size, { opaque: true });
      const buf = await sharp(Buffer.from(round), { density: 72 }).resize(size, size).png().toBuffer();
      const masked = await sharp(buf)
        .composite([{ input: circleMaskSvg(size), blend: 'dest-in' }])
        .png()
        .toBuffer();
      await mkdir(dir, { recursive: true });
      await sharp(masked).png().toFile(path.join(dir, 'ic_launcher_round.png'));
    }
    for (const [dpi, size] of Object.entries(adaptive)) {
      const dir = path.join(androidRes, `mipmap-${dpi}`);
      await mkdir(dir, { recursive: true });
      await sharp(Buffer.from(foreground), { density: 72 })
        .resize(size, size)
        .png()
        .toFile(path.join(dir, 'ic_launcher_foreground.png'));
    }

    const splashSet = [
      ['drawable', 480, 320],
      ['drawable-port-mdpi', 320, 480],
      ['drawable-port-hdpi', 480, 800],
      ['drawable-port-xhdpi', 720, 1280],
      ['drawable-port-xxhdpi', 960, 1600],
      ['drawable-port-xxxhdpi', 1280, 1920],
      ['drawable-land-mdpi', 480, 320],
      ['drawable-land-hdpi', 800, 480],
      ['drawable-land-xhdpi', 1280, 720],
      ['drawable-land-xxhdpi', 1600, 960],
      ['drawable-land-xxxhdpi', 1920, 1280],
    ];
    for (const [dir, w, h] of splashSet) {
      await renderSplashPng(splash, path.join(androidRes, dir, 'splash.png'), w, h);
    }
  }

  /* ---------- iOS ---------- */
  const iosAssets = path.join(ROOT, 'ios', 'App', 'App', 'Assets.xcassets');
  if (await exists(iosAssets)) {
    console.log('• iOS AppIcon + Splash');
    const appIcon = path.join(iosAssets, 'AppIcon.appiconset', 'AppIcon-512@2x.png');
    await renderPng(fullIcon, appIcon, 1024, 1024, { opaque: true });
    const splashDir = path.join(iosAssets, 'Splash.imageset');
    if (await exists(splashDir)) {
      // LaunchScreen.storyboard centers Splash at 144x144pt over #080b10 for zero-jump handoff.
      for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
        await renderPng(iosEmblem, path.join(splashDir, name), 512, 512, { opaque: false });
      }
    }
  }

  console.log('Icônes Manhunt v2 générées.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
