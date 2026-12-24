#!/usr/bin/env node
/**
 * Manhunt — générateur d'icônes et d'écrans de démarrage.
 *
 * Source de vérité : le mark vectoriel décrit ci-dessous (aucune police, aucun filtre SVG
 * pour un rendu déterministe avec librsvg/sharp).
 *
 * Sorties :
 *   resources/icon.svg, icon.png (1024), icon-foreground.png (1024, fond transparent),
 *   resources/splash.png, resources/splash-dark.png (2732x2732)
 *   public/icons/icon-192.png, icon-512.png, maskable-512.png, apple-touch-icon.png (180)
 *   public/favicon.svg
 *   + si présents : mipmaps Android (adaptive + legacy + splash) et AppIcon/Splash iOS.
 *
 * Usage : node scripts/generate-icons.mjs   (ou npm run icons)
 */
import sharp from 'sharp';
import { mkdir, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const BG = '#090b0f';
const ORANGE = '#ff5a1f';
const CYAN = '#35e0ff';
const INK = '#f4f6f9';
const EYE_FILL = '#0a1118';

const exists = async (p) => {
  try {
    await access(p);
    return true;
  } catch {
    return false;
  }
};

/** Définitions de dégradés partagées (préfixe d'id pour éviter les collisions). */
function defs(p) {
  return `
  <defs>
    <radialGradient id="${p}bgGlow" cx="50%" cy="46%" r="62%">
      <stop offset="0" stop-color="#112530"/>
      <stop offset="0.5" stop-color="#0b131b"/>
      <stop offset="1" stop-color="${BG}"/>
    </radialGradient>
    <radialGradient id="${p}sweep" gradientUnits="userSpaceOnUse" cx="0" cy="0" r="330">
      <stop offset="0.08" stop-color="${CYAN}" stop-opacity="0.46"/>
      <stop offset="0.6" stop-color="${CYAN}" stop-opacity="0.18"/>
      <stop offset="1" stop-color="${CYAN}" stop-opacity="0.02"/>
    </radialGradient>
    <linearGradient id="${p}bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0" stop-color="${ORANGE}"/>
      <stop offset="1" stop-color="${CYAN}"/>
    </linearGradient>
  </defs>`;
}

/**
 * Mark principal, centré sur (0,0), rayons en unités 1024.
 * Œil + réticule + balayage radar.
 */
function mark(p, { sweep = true } = {}) {
  return `
  <g>
    ${
      sweep
        ? `
    <!-- balayage radar (quadrant supérieur droit) -->
    <path d="M 0 0 L 108.8 -298.9 A 318 318 0 0 1 311.0 -66.1 Z" fill="url(#${p}sweep)"/>
    <line x1="26" y1="-5.6" x2="314" y2="-67.2" stroke="${CYAN}" stroke-opacity="0.92" stroke-width="6" stroke-linecap="round"/>
    <!-- échos radar -->
    <circle cx="214" cy="-156" r="24" fill="${CYAN}" fill-opacity="0.16"/>
    <circle cx="214" cy="-156" r="8.5" fill="${CYAN}"/>
    `
        : ''
    }
    <circle cx="-196" cy="-190" r="33" fill="none" stroke="${ORANGE}" stroke-width="5" stroke-opacity="0.8"/>
    <circle cx="-196" cy="-190" r="13" fill="${ORANGE}"/>

    <!-- œil -->
    <path d="M -256 0 C -168 -152 168 -152 256 0 C 168 152 -168 152 -256 0 Z"
          fill="${EYE_FILL}" stroke="${CYAN}" stroke-width="26" stroke-linejoin="round"/>
    <circle r="88" fill="none" stroke="${ORANGE}" stroke-width="24"/>
    <circle r="42" fill="${ORANGE}"/>
    <circle cx="-15" cy="-15" r="9" fill="${CYAN}"/>

    <!-- anneau réticule segmenté (4 ouvertures cardinales) -->
    <circle r="340" fill="none" stroke="${ORANGE}" stroke-width="30"
            pathLength="1920" stroke-dasharray="420 60" stroke-dashoffset="450"/>

    <!-- branches du réticule -->
    <g stroke="${CYAN}" stroke-width="18" stroke-linecap="round">
      <line x1="0" y1="-294" x2="0" y2="-396"/>
      <line x1="0" y1="294" x2="0" y2="396"/>
      <line x1="294" y1="0" x2="396" y2="0"/>
      <line x1="-294" y1="0" x2="-396" y2="0"/>
    </g>
  </g>`;
}

/** Coins HUD (uniquement pour l'icône « any » / iOS, jamais pour le maskable/adaptatif). */
function hudBrackets(inset = 110, len = 84, width = 14) {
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
  return `<g fill="none" stroke="${ORANGE}" stroke-width="${width}" stroke-linecap="butt" stroke-linejoin="miter">${paths
    .map((d) => `<path d="${d}"/>`)
    .join('')}</g>`;
}

/** Icône carrée 1024, fond plein (iOS / PWA any / resource). */
function iconSvg({ p = 'a', brackets = true, scale = 0.84, glow = true } = {}) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs(p)}
  <rect width="1024" height="1024" fill="${glow ? `url(#${p}bgGlow)` : BG}"/>
  <g opacity="0.5">
    <circle cx="512" cy="512" r="492" fill="none" stroke="${CYAN}" stroke-opacity="0.06" stroke-width="2"/>
  </g>
  <g transform="translate(512 512) scale(${scale})">${mark(p)}</g>
  ${brackets ? hudBrackets() : ''}
</svg>`;
}

/** Variante maskable : fond plein bord à bord, mark dans la zone sûre (80 %). */
function maskableSvg(size = 512) {
  // Rendu sur une base 1024 puis redimensionné : zone sûre respectée (mark ~64 % du canvas).
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs('m')}
  <rect width="1024" height="1024" fill="${BG}"/>
  <rect width="1024" height="1024" fill="url(#mbgGlow)" opacity="0.9"/>
  <g transform="translate(512 512) scale(0.8)">${mark('m')}</g>
</svg>`;
}

/** Avant-plan adaptatif Android : fond transparent, mark centré dans la zone sûre 66/108. */
function adaptiveForegroundSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs('f')}
  <circle cx="512" cy="512" r="300" fill="${CYAN}" fill-opacity="0.05"/>
  <g transform="translate(512 512) scale(0.7)">${mark('f')}</g>
</svg>`;
}

/** Icône ronde (legacy Android) : fond circulaire, mark sans coins HUD. */
function roundIconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  ${defs('r')}
  <circle cx="512" cy="512" r="512" fill="${BG}"/>
  <circle cx="512" cy="512" r="512" fill="url(#rbgGlow)"/>
  <g transform="translate(512 512) scale(0.73)">${mark('r')}</g>
</svg>`;
}

/* ---------- Wordmark géométrique « MANHUNT » (sans police) ---------- */

const LETTERS = {
  M: ['M0 100 V0 L32 54 L64 0 V100'],
  A: ['M0 100 L32 0 L64 100', 'M11 68 H53'],
  N: ['M0 100 V0 L64 100 V0'],
  H: ['M0 0 V100', 'M64 0 V100', 'M0 50 H64'],
  U: ['M0 0 V100 H64 V0'],
  T: ['M0 0 H64', 'M32 0 V100'],
};
const LETTER_W = 64;
const LETTER_GAP = 36;
const WORD_STEP = LETTER_W + LETTER_GAP;
const WORD_WIDTH = 7 * WORD_STEP - LETTER_GAP; // 580

function wordmark({ x, y, scale = 1, stroke = 16 }) {
  const word = 'MANHUNT';
  const parts = [];
  for (let i = 0; i < word.length; i++) {
    const ch = word[i];
    const color = i < 3 ? INK : ORANGE;
    parts.push(
      `<g transform="translate(${i * WORD_STEP} 0)" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linejoin="miter" stroke-linecap="butt">${LETTERS[ch]
        .map((d) => `<path d="${d}"/>`)
        .join('')}</g>`
    );
  }
  // Centrage optique : la demi-épaisseur du trait déborde à gauche/droite.
  const totalW = WORD_WIDTH + stroke;
  return `<g transform="translate(${x - (totalW / 2) * scale} ${y}) scale(${scale}) translate(${stroke / 2} 0)">${parts.join(
    ''
  )}</g>`;
}

/** Écran de démarrage 2732x2732 (fond sombre, logo + wordmark centrés). */
function splashSvg() {
  const cx = 1366;
  const markCy = 1112;
  const wmScale = 1.16;
  const wmTop = 1684;
  const wmH = 100 * wmScale;
  const barY = wmTop + wmH + 56;
  const wmHalf = ((WORD_WIDTH + 16) / 2) * wmScale;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="2732" height="2732" viewBox="0 0 2732 2732">
  ${defs('s')}
  <rect width="2732" height="2732" fill="${BG}"/>
  <rect width="2732" height="2732" fill="url(#sbgGlow)" opacity="0.95"/>

  <!-- radar de fond -->
  <g fill="none" stroke="${CYAN}" stroke-width="3">
    <circle cx="${cx}" cy="${markCy}" r="560" stroke-opacity="0.07"/>
    <circle cx="${cx}" cy="${markCy}" r="800" stroke-opacity="0.055"/>
    <circle cx="${cx}" cy="${markCy}" r="1040" stroke-opacity="0.04"/>
    <circle cx="${cx}" cy="${markCy}" r="1280" stroke-opacity="0.028"/>
    <line x1="${cx - 1280}" y1="${markCy}" x2="${cx + 1280}" y2="${markCy}" stroke-opacity="0.035"/>
    <line x1="${cx}" y1="${markCy - 1280}" x2="${cx}" y2="${markCy + 1280}" stroke-opacity="0.035"/>
  </g>

  <!-- halo -->
  <circle cx="${cx}" cy="${markCy}" r="430" fill="${CYAN}" fill-opacity="0.045"/>

  <!-- mark -->
  <g transform="translate(${cx} ${markCy}) scale(0.98)">${mark('s')}</g>

  <!-- wordmark -->
  ${wordmark({ x: cx, y: wmTop, scale: wmScale, stroke: 16 })}

  <!-- barre d'accent bicolore -->
  <rect x="${cx - wmHalf}" y="${barY}" width="${wmHalf - 14}" height="10" fill="${ORANGE}"/>
  <rect x="${cx + 14}" y="${barY}" width="${wmHalf - 14}" height="10" fill="${CYAN}"/>
  <circle cx="${cx}" cy="${barY + 5}" r="9" fill="${INK}"/>

  <!-- échos décoratifs sous la barre -->
  <g>
    <rect x="${cx - wmHalf}" y="${barY + 44}" width="${wmHalf * 0.32}" height="4" fill="${INK}" fill-opacity="0.28"/>
    <rect x="${cx + wmHalf - wmHalf * 0.32}" y="${barY + 44}" width="${wmHalf * 0.32}" height="4" fill="${INK}" fill-opacity="0.28"/>
  </g>
</svg>`;
}

/** Favicon vectoriel simplifié (64x64). */
function faviconSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <title>Manhunt</title>
  <defs>
    <radialGradient id="fvGlow" cx="50%" cy="46%" r="62%">
      <stop offset="0" stop-color="#112530"/>
      <stop offset="1" stop-color="${BG}"/>
    </radialGradient>
  </defs>
  <rect width="64" height="64" rx="14" fill="url(#fvGlow)"/>
  <rect x="0.75" y="0.75" width="62.5" height="62.5" rx="13.25" fill="none" stroke="${CYAN}" stroke-opacity="0.16" stroke-width="1.5"/>

  <g transform="translate(32 32)">
    <path d="M 0 0 L 3.4 -18.7 A 19.9 19.9 0 0 1 19.4 -4.1 Z" fill="${CYAN}" fill-opacity="0.22"/>
    <!-- branches du réticule -->
    <g stroke="${CYAN}" stroke-width="3.4" stroke-linecap="round">
      <line x1="0" y1="-18.6" x2="0" y2="-25.4"/>
      <line x1="0" y1="18.6" x2="0" y2="25.4"/>
      <line x1="18.6" y1="0" x2="25.4" y2="0"/>
      <line x1="-18.6" y1="0" x2="-25.4" y2="0"/>
    </g>
    <!-- anneau segmenté -->
    <circle r="21.6" fill="none" stroke="${ORANGE}" stroke-width="5" pathLength="1920" stroke-dasharray="420 60" stroke-dashoffset="450"/>
    <!-- œil -->
    <path d="M -16.4 0 C -10.8 -9.8 10.8 -9.8 16.4 0 C 10.8 9.8 -10.8 9.8 -16.4 0 Z"
          fill="${EYE_FILL}" stroke="${CYAN}" stroke-width="3.2" stroke-linejoin="round"/>
    <circle r="5.7" fill="none" stroke="${ORANGE}" stroke-width="2.8"/>
    <circle r="2.7" fill="${ORANGE}"/>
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
  // La source est carrée : « cover » centre le logo et remplit le fond sombre.
  await mkdir(path.dirname(outPath), { recursive: true });
  await sharp(Buffer.from(splash), { density: 72 })
    .resize(width, height, { fit: 'cover', position: 'centre' })
    .flatten({ background: BG })
    .removeAlpha()
    .png({ compressionLevel: 9 })
    .toFile(outPath);
}

function circleMaskSvg(size) {
  // Masque circulaire anti-aliasé (librsvg gère l'anticrénelage du path).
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
  // 1024 utile pour les stores / raccourcis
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
      // ic_launcher_round : icône ronde détourée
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

    // Splash Android (drawable + drawable-port-* + drawable-land-*)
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
      for (const name of ['splash-2732x2732.png', 'splash-2732x2732-1.png', 'splash-2732x2732-2.png']) {
        await renderSplashPng(splash, path.join(splashDir, name), 2732, 2732);
      }
    }
  }

  console.log('Icônes générées.');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
