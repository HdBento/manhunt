# AGENTS.md — Manhunt v2.1 Engineering & AI Agent Constitution

Authoritative technical reference for AI agents and human engineers working in `/opt/stacks/manhunt`.
Every architectural rule, visual invariant, permission boundary, protocol contract, and platform gotcha below is verified against the live **Manhunt v2.1** codebase. Follow every section strictly; never introduce regressions across web, iOS WebKit, Android 15 native, or older `v2.0.0+` clients.

---

## 1. Project Overview & Architecture Map

**Manhunt** is a real-time urban hide-and-seek / tactical pursuit game shipping simultaneously as:
1. A responsive **PWA** (desktop 3-column command center + one-handed mobile bottom-sheet shell).
2. A signed **Android APK** (`app.manhunt.game`, Capacitor 9, `minSdk 26`, `targetSdk 37`).
3. An **iOS Capacitor 9** app (Swift Package Manager, `iOS 16.0+`, unsigned IPA via GitHub Actions for AltStore/SideStore or Xcode signing).

### Technology Stack

| Layer | Technologies |
| --- | --- |
| **Frontend** | React 19, TypeScript 7, Vite 8 (`@vitejs/plugin-react`), Zustand 5 (`persist` middleware), Lucide icons, self-hosted `@fontsource/{anton,space-grotesk,jetbrains-mono}` |
| **3D Map & Offline** | MapLibre GL JS 6 (`maplibre-gl` WebGL 3D extruded buildings, pitch/bearing) + Leaflet 1.9 automatic fallback, OpenFreeMap vector tiles, Google Satellite Hybrid, Esri fallbacks, Cache Storage + Service Worker (`public/sw.js`) + `src/lib/offlineMap.ts` |
| **Backend** | Node.js `>=24` (ESM), Express 5, Socket.IO 4.8, SQLite (`better-sqlite3`, WAL mode), `jsonwebtoken`, `bcryptjs`, `multer`, `express-rate-limit`, `dotenv` |
| **Voice & TTS** | WebRTC peer-to-peer mesh multi-room voice (`global`, `hiders`, `seekers`, `squad`, `gm`); Speechify `simba-3.5` pre-generated 3-language × 2-gender static MP3 pack (`server/assets/tts-pack/`) + live MP3 cache + Web Speech API fallback |
| **Media Security** | AES-256-GCM encryption at rest (`data/uploads/*.enc`), magic-byte validated avatars (`data/avatars/`), Gravatar SHA-256 fallback (`d=mp`) |
| **Native & QA** | Capacitor 9 (`app`, `camera`, `geolocation`, `haptics`, `splash-screen`, `status-bar`), `node --test` server suite, Playwright (Chromium + WebKit iOS), Pixel 7 Android 15 AVD |

### Directory & Ownership Map

| Path | Responsibility |
| --- | --- |
| `server/index.js`, `server/app.js` | HTTP + Socket.IO bootstrap, security/CORS headers, protocol middleware, `/api` & `/downloads` mounts, SPA fallback, 1s tick loop |
| `server/protocol.js` | Wire protocol constants (`PROTOCOL_VERSION = 2`), header/socket negotiation, `426 Upgrade Required` middleware, `SERVER_CAPABILITIES` |
| `server/config.js`, `server/db.js`, `server/auth.js`, `server/presence.js`, `server/utils.js` | Environment config, SQLite schema & lightweight migrations, JWT/bcrypt/Gravatar auth, online presence, haversine/centroid/clamp geometry |
| `server/gameConstants.js`, `server/settings.js` | Roles, channels, 9 shop boosts, 4 game presets, 5 shop presets, `LIVE_RULE_KEYS`, `GM_MARKER_KINDS`, `normalizeSettings()` clamping |
| `server/gameManager.js` | Authoritative match state machine (`lobby → countdown → hiding → active ↔ paused_danger → ended`), permissions, pings, trails, anti-camping, loop-shrink, height limit, Duo GPS, tags, heartbeat, serialization |
| `server/engine/economy.js` | Coins, passive income, loot chests, 9 shop boosts, stock/per-player limits, decoy beacons, tracker lock, EMP jammer, pause timer shifting |
| `server/engine/gmControls.js` | All GM/Host commands (pause/resume, timers, skip phase, role/transfer/revive/capture/kick/mute/squad, coins, boosts, zone, chests, reveal, announce, `gm:updateShop`, `gm:updateRules`, `gm:setBounty`, `gm:placeMarker`/`removeMarker`/`clearMarkers`, `gm:bulkAction`) |
| `server/engine/squads.js` | Multi-player squads, friend-group import, whole-squad role assign, group-preserving auto-assign, independent per-role No-Split evaluation |
| `server/engine/zone.js` | Multi-stage shrinking circle interpolation, center drift, out-of-zone grace & penalties (`warning` / `ping_reveal` / `auto_capture`), GM zone control |
| `server/engine/voice.js` | Isolated multi-room voice membership, strict peer signaling validation, automatic eviction on role/squad/GM changes |
| `server/engine/ttsHelper.js`, `server/tts.js`, `server/assets/tts-pack/` | 33 trilingual (`fr`/`en`/`zh`) announcer cues, 198 pre-generated MP3s (`male`/`female`), LRU + disk cache, Speechify `simba-3.5` synthesis |
| `server/routes.js`, `server/realtime.js` | REST endpoints (`/api/*`) and Socket.IO event handlers (`on(event, handler)` with `{ ok, ... }` acks + binary `stream:chunk`/`stream:end`) |
| `server/tests/*.test.js` | Authoritative Node test runner suite (`protocol-compat`, `tts`, `v2-gameplay`, `v2-gm-squads-voice`, `game-core`, `mechanics`, `comms-safety`, `danger-history`, `duo`, `pings-media`, `auth-social`, `profile-avatar`) |
| `src/main.tsx`, `src/App.tsx`, `index.html` | Font/CSS loading, WebAudio unlock, SW registration, auth/server-setup/home/game routing, `<StartupSplash />` |
| `src/components/` | Reusable visual primitives: `BrandMark.tsx`, `StartupSplash.tsx`, `TacticalRadar.tsx`, `MapView.tsx`, `TrailMap.tsx`, `MapEntityPopover.tsx`, `GameBottomSheet.tsx`, `CustomEmoji.tsx`, `EmojiPicker.tsx`, `ProtectedImg.tsx`, `ErrorBoundary.tsx`, `ui.tsx` |
| `src/game/` | Active match UI & runtime: `context.tsx`, `LobbyPanel.tsx`, `ActionPanel.tsx`, `ShopPanel.tsx`, `ChatPanel.tsx`, `GmPanel.tsx`, `SettingsForm.tsx`, `InfoPanels.tsx`, `Modals.tsx`, `CountdownOverlay.tsx`, `HeartbeatHud.tsx`, `ZoneHud.tsx`, `useVoice.ts` |
| `src/screens/` | Top-level screens: `AuthScreen.tsx`, `HomeScreen.tsx`, `PlayPanel.tsx`, `FriendsPanel.tsx`, `GroupsPanel.tsx`, `HistoryPanel.tsx`, `ProfilePanel.tsx`, `GameScreen.tsx` |
| `src/lib/` | Client infrastructure: `types.ts`, `protocol.ts`, `api.ts`, `socket.ts`, `mapTiles.ts`, `offlineMap.ts`, `ttsClient.ts`, `haptics.ts`, `sound.ts`, `geo.ts`, `camera.ts`, `emojis.ts`, `presets.ts`, `avatar.ts`, `format.ts`, `useAssetUrl.ts` |
| `src/store/` | Zustand stores: `auth.ts`, `prefs.ts` (persisted `mh-prefs` v2 + native theme sync), `toast.ts` |
| `src/styles/` | Design system & layout CSS: `base.css`, `home.css`, `game.css`, `game-panels.css` |
| `public/sw.js`, `public/manifest.webmanifest` | PWA offline shell, `manhunt-v2.1.0-tiles` map cache, `manhunt-v2.1.0-tts` cue cache (never intercepts `/field-kit/`; activation preserves `manhunt-kit-*` caches) |
| `public/field-kit/` | Companion offline PWA served at `/field-kit/` (POV HUD recorder, round clock, secret team draw, edit timeline); own service worker + `manhunt-kit-*` caches, no account/backend, installable on Android & iPhone; covered by `server/tests/field-kit.test.js` |
| `scripts/` | `generate-icons.mjs`, `generate-tts-pack.mjs`, `sync-speechify-key.sh`, `build-android.sh`, `package-ios-unsigned.sh` |
| `android/`, `ios/`, `capacitor.config.ts` | Capacitor 9 Android (Gradle 9.8 / AGP 9.4 / R8) and iOS (SwiftUI + SPM) projects |
| `tests/e2e/` | Playwright specs (`01-auth-social` through `07-v2-features-ios-webkit`, including 14-resolution `04-visual-matrix.spec.ts`) |
| `docs/` | `PROTOCOL.md`, `DEPLOYMENT.md`, `FEATURES.md`, `NATIVE.md`, `NATIVE-BUILD-LOG.md`, `TEST-REPORT.md` |

### Key Entry Points

- **Backend start**: `server/index.js` → `createManhuntServer()` in [server/app.js](file:///opt/stacks/manhunt/server/app.js).
- **Frontend boot**: [index.html](file:///opt/stacks/manhunt/index.html) → [src/main.tsx](file:///opt/stacks/manhunt/src/main.tsx) → `src/App.tsx`.
- **Match state engine**: `GameManager` in [server/gameManager.js](file:///opt/stacks/manhunt/server/gameManager.js).
- **Android native entry**: [MainActivity.java](file:///opt/stacks/manhunt/android/app/src/main/java/app/manhunt/game/MainActivity.java).
- **iOS launch screen**: [LaunchScreen.storyboard](file:///opt/stacks/manhunt/ios/App/App/Base.lproj/LaunchScreen.storyboard).

---

## 2. UI/UX & Design System Constitution

### 2.1 Three WCAG AA/AAA Theme Palettes (`src/styles/base.css`)

All UI surfaces, text, borders, pills, HUD chips, and role badges MUST consume CSS custom properties defined on `html[data-theme='dark' | 'light' | 'night']` in [base.css](file:///opt/stacks/manhunt/src/styles/base.css):

| Theme | Token (`data-theme`) | `--bg` | `--surface` | `--text` | Hunter (`--hunter`) | Hider (`--hider`) | GM (`--gm`) | Purpose |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| **Tactical Obsidian** (default) | `dark` | `#080b10` | `#111620` | `#f4f6fa` | `#ff682e` | `#3ce2ff` | `#b892ff` | Standard high-contrast dark tactical UI |
| **Tactical Daylight** | `light` | `#f1f4f9` | `#ffffff` | `#0f1724` | `#c83c08` | `#006e8c` | `#6432d6` | Full outdoor sunlight readability (`>= 4.55:1`) |
| **Stealth Night** | `night` | `#050303` | `#120a09` | `#f2e2d9` | `#ff6b3d` (warm orange) | `#4fd1c5` (cool teal) | `#d6a6ff` | Low-glare night vision **without** v1 Hunter/Hider color collision |

**Non-Negotiable Theme Rules:**
- **NEVER** hardcode dark background hexes (`#080b10`, `#111620`, `rgba(10,14,21,…)`) in component inline styles or stylesheets for UI panels/cards/modals — always use `var(--bg)`, `var(--surface)`, `var(--surface-2)`, `var(--hud-bg)`, `var(--glass-strong)`, etc. (Exception: `<StartupSplash />` and native splash backgrounds intentionally stay `#080b10`, and video containers stay `#040608`.)
- **NEVER** add inline `<body style="background: ...">` to `index.html`. Keep the `<style>` tag in [index.html](file:///opt/stacks/manhunt/index.html) that keys `background-color` off `html[data-theme="dark|light|night"]`.
- **NEVER** break Light Mode `.segmented` specificity: [base.css](file:///opt/stacks/manhunt/src/styles/base.css) uses `html[data-theme='light'] .segmented:not(.orange):not(.cyan):not(.violet) button.active` so tinted segmented controls retain their semantic accent fill in Light Mode.
- **NEVER** apply global `!important` CSS filters to map tiles or map canvases. Only scoped selectors in [game.css](file:///opt/stacks/manhunt/src/styles/game.css) (such as `[data-tile-fallback='esri']` or `html[data-theme='night']` subtle sepia) may touch `.leaflet-tile`.

### 2.2 Typography

Self-hosted via `@fontsource` in [src/main.tsx](file:///opt/stacks/manhunt/src/main.tsx) (works 100% offline, zero Google Fonts network dependency):
- `--font-display`: `'Anton'` (weight `400`, uppercase display titles `h1`–`h3`, countdown digits, `.game-title`).
- `--font-ui`: `'Space Grotesk'` (`400`, `500`, `600`, `700`, body copy, buttons, forms, panels).
- `--font-mono`: `'JetBrains Mono'` (`400`, `600`, `700`, clocks, distances, join codes, coordinates, `.eyebrow`, `.pill`).

### 2.3 Brand Identity & Seamless Boot Splash

- **`<BrandMark />` / `<Logo showVersion />`** ([BrandMark.tsx](file:///opt/stacks/manhunt/src/components/BrandMark.tsx)): Single unified **Reticle · Compass · Radar** emblem shared with [scripts/generate-icons.mjs](file:///opt/stacks/manhunt/scripts/generate-icons.mjs) (PWA icons, Android adaptive foreground/mipmaps, iOS AppIcon + Splash). Uses 4 deterministic quadrant bezel arcs (`#ff5a1f`), North chevron, center locked target core, and stepped cyan sweep wedge (`#35e0ff`) strictly trailing counterclockwise behind `0°`. No SVG `<filter>` or external fonts inside generated icon SVGs so `sharp`/librsvg output is deterministic.
- **`<StartupSplash />`** ([StartupSplash.tsx](file:///opt/stacks/manhunt/src/components/StartupSplash.tsx)): Portal overlay (`z-index: 999`, `#080b10` background, `144×144` emblem ring matching iOS `LaunchScreen.storyboard` `144×144pt` and Android 12+ SplashScreen for zero-jump handoff). Runs non-blocking (~1.05s normal, ~320ms `prefers-reduced-motion`, 2400ms hard safety cap). Controllable via `?boot=1`, `sessionStorage['mh_boot_seen']`, and `localStorage['mh_skip_splash'] = '1'` (used by Playwright visual tests).

### 2.4 Realistic Radar Physics (`<TacticalRadar />`)

Implemented in [TacticalRadar.tsx](file:///opt/stacks/manhunt/src/components/TacticalRadar.tsx) using High-DPI Canvas2D (`dpr <= 2`, `aspect-ratio: 1` strictly circular, never stretched):
- Clockwise angular velocity $\omega = 2\pi / \text{periodSec}$.
- **Leading needle locked at exact `0°` leading crest** ($\theta_{\text{lead}}$) drawn *on top* of the sweep trail with bloom + specular outer-rim spark.
- **Phosphor afterglow strictly trailing counterclockwise behind the needle**: `ctx.createConicGradient(canvasAngle, cx, cy)` with transparent stops `0.0..0.71` and exponential brightening `0.80 → 1.0` (occupying $[-100.8^\circ, 0^\circ]$ behind $\theta_{\text{lead}}$), plus a 24-slice fallback if `createConicGradient` is unavailable. Never detach the trail from the needle or let glow bleed ahead of `0°`.
- **Azimuth-synchronized blips**: Each target ignites on exact beam strike ($\text{lagRad} = (\theta_{\text{lead}} - \beta + 2\pi) \bmod 2\pi$), emits an expanding sonar ring (`sinceHitSec < 1.15s`), flashes white (`< 0.22s`), and decays exponentially ($\tau = \max(1.2, 0.45 \cdot \text{period})$).
- Respects `ResizeObserver`, `IntersectionObserver`, `document.visibilitychange`, and `prefers-reduced-motion` (zero wasted frames offscreen/backgrounded).

### 2.5 3D Map Engine & High-Quality Offline Maps

Implemented across [src/lib/mapTiles.ts](file:///opt/stacks/manhunt/src/lib/mapTiles.ts), [src/lib/offlineMap.ts](file:///opt/stacks/manhunt/src/lib/offlineMap.ts), [src/components/MapView.tsx](file:///opt/stacks/manhunt/src/components/MapView.tsx), [src/components/TrailMap.tsx](file:///opt/stacks/manhunt/src/components/TrailMap.tsx), [src/components/MapEntityPopover.tsx](file:///opt/stacks/manhunt/src/components/MapEntityPopover.tsx), and [public/sw.js](file:///opt/stacks/manhunt/public/sw.js):

- **Primary Engine — MapLibre GL JS 6 (`maplibre-gl`)**:
  - Call `configureMapLibreWorker()` (binds Vite `?url` module worker) and probe `isWebGLSupported()` (explicitly calls `WEBGL_lose_context` so iOS Safari never leaks a WebGL slot). If WebGL is unsupported or context creation fails, `MapView` / `TrailMap` automatically falls back to Leaflet so the map never renders blank.
  - True 3D camera (`pitch: 52` when `is3D` is enabled, `pitch: 0, bearing: 0` in 2D) + `building-3d` `fill-extrusion` layers using OpenFreeMap `render_height` / `render_min_height`.
- **Tile Provider Policy (NEVER CartoDB, NEVER OSM default `403`):**
  - **Light (`google_light`) & Night (`google_night`)**: Keyless **OpenFreeMap** vector tiles (`https://tiles.openfreemap.org/planet` + `fonts/{fontstack}/{range}.pbf`) styled with tactical Daylight / Obsidian palettes + 3D extruded buildings. Note: for raster fallback or legacy Leaflet Google Night tiles, `GOOGLE_NIGHT_APISTYLE` MUST keep 8-digit ARGB (`#ffRRGGBB`) — Google ignores 6-digit hex!
  - **Satellite (`google_hybrid` / `google_satellite`)**: Retina **Google Satellite Hybrid** (`mt{0..3}.google.com/vt/lyrs=y&scale=2`) + translucent OpenFreeMap 3D buildings (`fill-extrusion-opacity: 0.44`) + cyan building rim.
  - **Automatic Esri Fallback**: After `TILE_ERROR_THRESHOLD = 4` errors within `TILE_ERROR_WINDOW_MS = 5000` (while online), automatically switches to **Esri** (`World_Street_Map`, `World_Dark_Gray_Base` + `Reference`, or `World_Imagery` + `World_Boundaries_and_Places`).
  - **NEVER** use `basemaps.cartocdn.com` (strictly excluded from `mapTiles.ts` and `public/sw.js`).
- **Offline Play-Area Pre-Caching**:
  - `public/sw.js` (`VERSION = 'manhunt-v2.1.0'`) maintains 3 caches: `manhunt-v2.1.0-shell`, `manhunt-v2.1.0-tiles` (max `900` entries, caches OpenFreeMap vector tiles/TileJSON/glyphs + Google + Esri), and `manhunt-v2.1.0-tts` (max `250` entries, caches `/api/tts/cue/*` so generic voice cues play offline too!).
  - `src/lib/offlineMap.ts` exports `downloadOfflineArea()`, `estimateOfflineAreaTiles()`, `getOfflineCacheStats()`, and `clearOfflineTiles()`. Downloads tiles covering `radiusMeters * 1.4` (`MAX_OFFLINE_TILES = 220`, concurrency `6`) across OpenFreeMap `z12..z14` (overzooms smoothly to `z21+`) + Noto Sans font glyphs + Google/Esri raster tiles (`z12..z16` for satellite/Esri, `z13..z15` backup for vector) directly into `OFFLINE_TILE_CACHE_NAME = 'manhunt-v2.1.0-tiles'`, persisting saved areas in `localStorage['mh_offline_map_areas_v1']`.
- **Markers, Clustering, Labels & GeoJSON Overlays**:
  - GeoJSON WebGL sources/layers render the inverted world-minus-circle crimson danger mask, play/shrinking zone boundary, dashed next zone target, GPS trails, squad separation tethers, tracker lock vector, imprecise ping circles, and chest collect halos.
  - Persistent diff-based `maplibregl.Marker` registry (zero full DOM rebuilds) handles players, screen-space `+N` multi-role arc Stack Pins (`.mp-stack-pin`, `.mp-stack-count`), `<MapEntityPopover />` (clamped inside HUD safe insets), 4-slot greedy label collision (`b`/`t`/`r`/`l`/`hidden` across `smart`/`all`/`compact` modes), 3-tier `[data-zoom-lod]` (`close`/`mid`/`far`), hub/meeting pins, chests, decoys, clickable `.ping-circle` photo markers, GM custom markers (`gmMarkers`, `.gm-marker-pin`), golden bounty badges (`bounties`, `.bounty-pill`), and floating map reactions.
  - **Map DOM / QA Attributes**: `.map-view` exposes `data-map-engine="maplibre"|"leaflet"`, `data-map-ready="true"|"false"`, `data-map-3d`, `data-map-pitch`, `data-map-bearing`, `data-map-style`, `data-tile-fallback`, `data-zoom-lod`, and `data-label-mode`, alongside `.maplibregl-canvas` and `[data-testid="map-3d-toggle"]` (internal fallback pill auto-hidden when parent controls `is3D`). E2E map assertions MUST target these attributes / `.maplibregl-canvas` (not Leaflet-only `.leaflet-tile-loaded` selectors).

### 2.6 One-Handed Mobile UX & Z-Index Hierarchy

- **`<GameBottomSheet />`** ([GameBottomSheet.tsx](file:///opt/stacks/manhunt/src/components/GameBottomSheet.tsx)): 3-snap draggable sheet (`collapsed` 88px / `peek` ~44% / `expanded` `viewportH - 56px`). **MUST drive `--sheet-h` (actual visible height) rather than offscreen `translateY`**, so `.sheet-body` scroll area always matches the exact onscreen height and never clips controls off the bottom.
- **WebKit Touch/Selection Guard**: `.sheet-handle-area`, `.game-topbar`, `.mobile-map-stage`, `.map-view`, `.compass-widget`, `.map-thumb-dock`, `.map-utility-rail`, and `.sheet-tabs` MUST keep `-webkit-user-select: none; user-select: none; -webkit-touch-callout: none;` so iOS Safari/WebKit drags never highlight text across the map.
- **Landscape Side-Drawer**: At `@media (max-width: 1024px) and (max-height: 500px)`, `.game-bottom-sheet` switches to a collapsible left side-drawer (`width: min(320px, 78vw)`) so the map stays 100% full height.
- **Mobile Toasts**: Centered near the top (`top: calc(58px + var(--safe-top))`) on `<= 720px` so toasts never cover the bottom sheet or thumb dock.
- **Strict Z-Index Hierarchy** (do not break ordering):

| Layer | Selector / Component | `z-index` |
| --- | --- | --- |
| Map canvas | `.map-view` | `1` |
| Game topbar | `.game-topbar` | `120` |
| Offline banner | `.offline-banner` | `150` |
| Heartbeat vignette | `.heartbeat-lvl-* .game-map-wrap::after` | `450` |
| Map alerts / top HUD / top-right controls | `.map-alert` (`480`) / `.map-hud-top-stack` (`490`) / `.map-ui-topright` (`500`) | `480–500` |
| Utility rail & expanded sheet scrim | `.map-utility-rail`, `.sheet-backdrop-sliver` | `510` |
| Thumb dock | `.map-thumb-dock` | `515` |
| Bottom sheet & pick-mode hint | `.game-bottom-sheet`, `.map-pick-hint` | `520` |
| Chest collect banner / quick taunt popover / countdown | `525` / `530` / `540` | `525–540` |
| Entity stack popover | `.map-entity-popover` (`<MapEntityPopover />`) | `560` |
| Floating taunts layer | `.taunt-layer` | `620` |
| Modals | `.modal-backdrop` | `700` |
| Toasts | `.toast-host` | `800` |
| Boot splash | `.startup-splash` (`<StartupSplash />`) | `999` |

- **14-Resolution Responsive Matrix** ([tests/e2e/04-visual-matrix.spec.ts](file:///opt/stacks/manhunt/tests/e2e/04-visual-matrix.spec.ts)): Every screen (`auth`, `home`, `lobby`, `active-hider`, `active-gm`, `ended`) MUST pass with zero horizontal overflow (`scrollWidth <= innerWidth + 1`) from **`280×653` Galaxy Fold cover** (`<= 320px` ultra-narrow topbar rules) and `320×568` through `360×740`, `375×667`, `375×812`, `393×852`, `412×915`, `430×932`, `820×1180`, `844×390`, `915×412`, `1180×820`, `1280×720`, up to **`1440×900` Desktop**.

### 2.7 24 Custom Manhunt SVG Emojis (`src/lib/emojis.ts`, `src/components/CustomEmoji.tsx`)

- **Exact 24 Shortcodes** (synced between `server/gameConstants.js` and `src/lib/emojis.ts`):
  - **Rôles (6)**: `:hunter:`, `:hider:`, `:crown:`, `:squad:`, `:caught:`, `:skull:`
  - **Boosts & Loot (6)**: `:ghost:`, `:shield:`, `:decoy:`, `:tracker:`, `:chest:`, `:coin:`
  - **Signaux (6)**: `:radar:`, `:heartbeat:`, `:zone:`, `:eye:`, `:siren:`, `:sos:`
  - **Actions (6)**: `:run:`, `:stealth:`, `:smoke:`, `:boom:`, `:trophy:`, `:gg:`
- **XSS-Safe Rendering**: Always render user-authored messages through `<EmojiText />` (splits via `parseEmojiTokens()` into React text `<Fragment>`s and `<CustomEmoji />` SVG elements — **NEVER** `dangerouslySetInnerHTML`). Messages containing strictly 1–3 custom emojis auto-scale to jumbo size (`34px`). Use `replaceShortcodesWithUnicode()` before sending text to Web Speech API / plain notifications.

---

## 3. Gameplay, Permissions & Privacy Invariants

All gameplay state is **100% server-authoritative** in `server/gameManager.js` and `server/engine/*`. Clients are untrusted views.

### 3.1 Strict `canManage` vs `hasOmniscience` Split

Never conflate match-management permissions with map omniscience ([server/gameManager.js](file:///opt/stacks/manhunt/server/gameManager.js)):

| Predicate | Who has it | What it grants |
| --- | --- | --- |
| `canManage(game, userId)` | Dedicated GM (`role === 'gm'`) if present; otherwise `game.hostUserId` | Match management: start/end/reset, pause/resume, timers, skip phase, role switch, revive/capture/kick/mute/squad, coins, boost grant/clear, zone move/control, chest spawn/remove, revealAll, TTS announce, and v2.1 `gm:updateShop`, `gm:updateRules`, `gm:setBounty`, `gm:placeMarker`/`removeMarker`/`clearMarkers`, `gm:bulkAction` |
| `hasOmniscience(game, userId)` | Dedicated GM (`role === 'gm'`), Spectator when `settings.spectatorFullVision === true`, or Manager ONLY when `settings.hostOmniscience === true` (default `false`) | Live enemy GPS (`canSeeLive`), enemy trails, enemy economy/inventory, decoy locations & `isDecoy` flags on pings/tracker, secret chest `coinsReward` & `hasBonusBoost`, non-admin `gm` events, live non-emergency video stream relays |

**Invariant**: A playing Host (e.g., Host playing as `hider` or `seeker` with `hostOmniscience: false`) MUST be able to execute all management controls (including live shop customization, live rule edits, bounties, markers, and bulk actions) **without ever leaking enemy GPS, enemy trails, decoy status, or hidden chest loot**. Even `gm:bulkAction` (`ping_hiders`/`ping_player`) filters returned ping coordinates by `hasOmniscience || actor.role === 'seeker' || actor.id === target.id`.

### 3.2 Strict Private Text & Voice Rooms

- **5 Channels**: `global`, `hiders`, `seekers`, `squad` (isolated per squad via key `squad:<squadId>`), `gm`.
- **Text isolation**: Both `chat:send` and `GET /api/games/:id/messages` authorize through `resolveMessageChannelKey(game, userId, channel)`. Hiders never read `seekers`, Seekers never read `hiders`, non-squad members never read `squad:<id>`, and dedicated GM cannot eavesdrop on `hiders`/`seekers` private chats.
- **Voice isolation** ([server/engine/voice.js](file:///opt/stacks/manhunt/server/engine/voice.js)): `voice:join`, `voice:update`, `voice:peer-joined/left`, and `voice:signal` verify `isAuthorizedForRoomKey()` on **both** sender and recipient in the exact same `roomKey`.
- **Auto-Eviction**: Any role transition (capture, revive, `gm:setPlayerRole`, `gm:bulkAction` `swap_teams`), squad join/leave/delete, or GM claim/transfer MUST invoke `evictInvalidVoiceRoom()` / `evictAllInvalidVoiceRooms()`, sending `voice:force-leave` and terminating peers immediately.

### 3.3 Core Engine Invariants

- **Economy, Boost Shop & Atomicity** ([server/engine/economy.js](file:///opt/stacks/manhunt/server/engine/economy.js)):
  - In both `buyShopBoost` (`activateNow: true`) and `activateBoost`, **always execute `applyBoostEffect()` BEFORE deducting coins, removing the inventory item, or committing cooldowns**. A rejected activation (e.g., EMP-jammed `tracker` or zero eligible targets) must never consume coins or inventory.
  - v2.1 live shop controls (`gm:updateShop`) enforce `settings.shopOpen`, `player.shopLocked`, per-boost `shopConfig[kind]` (`enabled`, `price`, `durationSec`, `cooldownSec`, `allowedRoles`, `maxPerPlayer`, `globalStock`, `remainingGlobalStock`), 5 `SHOP_PRESETS` (`full`, `stealth_only`, `no_tracker`, `flash_sale`, `hardcore`), and remain 100% backwards-compatible with legacy `boostPrices` and `shopPriceMultiplier`.
- **Shrinking Zone & Pause Timer Shifting** ([server/engine/zone.js](file:///opt/stacks/manhunt/server/engine/zone.js), `resumeDanger()`):
  - When resuming from `paused_danger` (danger, injury, or `gm_pause`), compute `pauseDuration` and shift **every** active deadline: `countdownEndsAt`, `hideEndsAt`, `matchEndsAt`, `revealAllUntil`, `nextPingAt`, `nextBoostAt`, `nextChestAt`, `camping.since`, `loop.recent[].t`, `zone.{shrinkStartedAt,shrinkEndsAt,nextChangeAt}`, `outsideSince`, `lastZonePenaltyAt`, economy/boost expirations & cooldowns, `squad._sepByRole[].violatingSince`, `bounties[].expiresAt`, `gmMarkers[].expiresAt`, and open `tags[].{expiresAt,resolveAt}`.
- **Multi-Level Heartbeat & Ghost Suppression**:
  - Server emits `proximity` (`level: 0..4`, `bpm: [0, 65, 90, 125, 165]`, `meters`, `intensity`, `thresholds`, `nearestSeekerCount`, `suppressedByGhost`) **only to `hider` sockets** every `1.5s` during `active`.
  - Active Ghost (`isGhostActive`) suppresses proximity (`level: 0, meters: null, suppressedByGhost: true`), suppresses scheduled auto-pings, hides from `sonar_pulse`/`radar`/`lock`, and immediately breaks any seeker `tracker` lock.
- **No-Split Squad Rules** ([server/engine/squads.js](file:///opt/stacks/manhunt/server/engine/squads.js)):
  - `evaluateSquadSeparations()` evaluates `activeSeekers` and `activeHiders` **independently** (`sq._sepByRole.seeker` and `sq._sepByRole.hider`) so mixed squads after partial captures continue enforcing cohesion on both halves.
  - Enforces `groupMaxSeparationMeters`, `groupSeparationGraceSec`, and `groupSeparationPenalty` (`warning` | `ping_reveal` | `capture_lock` → sets `captureLocked` blocking `tag:attempt` for seekers, or `actionsLocked` blocking shop/boosts for hiders).
- **Encrypted Media & Avatar Safety**:
  - Photo/video/emergency uploads are encrypted at rest with **AES-256-GCM** (`iv[12] + authTag[16] + ciphertext`, `0o600` file mode). Avatars are verified strictly by magic bytes (PNG, animated GIF, JPEG, WebP only — SVG/HTML rejected with `415`). User emails are never exposed outside authenticated `/api/auth/me`.

---

## 4. Protocol & Future-Proofing Backwards Compatibility Rules (`v2.0.0+` Guarantee)

Full specification lives in [docs/PROTOCOL.md](file:///opt/stacks/manhunt/docs/PROTOCOL.md). Every engineer and agent MUST obey these wire invariants:

- **Current Contract** ([server/protocol.js](file:///opt/stacks/manhunt/server/protocol.js)):
  - `PROTOCOL_VERSION = 2`
  - `MIN_SUPPORTED_PROTOCOL = 2`
  - `MIN_COMPAT_CLIENT_VERSION = '2.0.0'`
  - `SERVER_VERSION = '2.1.0'` (automatically tracks `package.json` when `>= 2.1.0`)
  - `SERVER_CAPABILITIES`: `['squads', 'shop_custom', 'gm_live_rules', 'gm_bounty', 'gm_markers', 'tts_multilang_3', 'tts_gender', 'map_3d', 'offline_map', 'private_voice']`
- **NEVER Break Older `v2.0.0+` APKs/IPAs**:
  - Headerless HTTP clients and `{ token }`-only Socket.IO clients (`v2.0.0`) MUST ALWAYS succeed cleanly. Reject with `426 Upgrade Required` (`code: 'upgrade_required'`) **ONLY** when a client explicitly announces `protocolVersion < 2`.
  - All HTTP/Socket/GameState additions MUST be **strictly additive** with sensible server defaults (e.g., `shopOpen: true`, `ttsVoiceGender: 'female'`, `shopConfig: {}`, `bounties: []`, `gmMarkers: []`).
  - Never rename, delete, or narrow the type of an existing field, event name, or REST route within protocol `2`.
  - Feature-gate new UI panels/controls using `capabilities` from `/api/config` or `server:welcome`.
  - Clients MUST gracefully ignore unknown enum values, unknown `ShopBoostKind`s, unknown `TtsCueId`s, and unknown `GameEvent.type`s instead of crashing.

---

## 5. Speechify TTS & Secrets Hygiene

### 5.1 Trilingual × 2-Gender Voice Architecture

Implemented in [server/tts.js](file:///opt/stacks/manhunt/server/tts.js), [server/engine/ttsHelper.js](file:///opt/stacks/manhunt/server/engine/ttsHelper.js), [server/routes.js](file:///opt/stacks/manhunt/server/routes.js), and [src/lib/ttsClient.ts](file:///opt/stacks/manhunt/src/lib/ttsClient.ts):

- **Model**: `simba-3.5` (NEVER use deprecated `simba-multilingual`).
- **Consistent Cross-Language Voices** (verified HTTP 200 valid 24kHz 128kbps MP3 across `fr-FR`, `en-US`, and `zh-CN`):
  - **Male (`male`)**: `wyatt_32` (`SPEECHIFY_VOICE_MALE`)
  - **Female (`female`, default)**: `geffen_32` (`SPEECHIFY_VOICE_FEMALE`, `SPEECHIFY_DEFAULT_GENDER=female`)
- **Pre-Generated Static Voice Pack (`server/assets/tts-pack/`)**:
  - **198 MP3 files**: all 33 `TTS_CUE_IDS` × 3 languages (`fr`, `en`, `zh`) × 2 genders (`male`, `female`), `10.18 MB` total (`10,672,974` bytes) + `manifest.json`.
  - Idempotent generator: `node scripts/generate-tts-pack.mjs` (supports `--verify-only`, `--force`, `--lang fr|en|zh`, `--gender male|female`, `--concurrency N`).
- **Audio Resolution Order** (zero latency & zero quota for generic cues!):
  1. **Static pack** (`server/assets/tts-pack/<lang>/<gender>/<cueId>.mp3` → `source: 'pack'`, `0ms`, works offline and even with **no `SPEECHIFY_API_KEY`**).
  2. **In-memory LRU cache** (max `100` entries).
  3. **Disk cache** (`data/tts-cache/<24-hex-sha256>.mp3`).
  4. **Live Speechify API (`simba-3.5`)** (used for dynamic GM custom announcements & variable cues; in-flight deduplicated; `5000ms` timeout).
  5. **Graceful fallback**: HTTP `503 { error, fallback: 'browser_tts', text, lang, gender }` → `src/lib/ttsClient.ts` speaks cleanly via Web Speech API (`fr-FR` / `en-US` / `zh-CN`).
- **REST Endpoints** (authenticated):
  - `GET /api/tts/cues` — cue catalog (`fr`/`en`/`zh`), `langs`, `genders`, `voices`, `packAvailable`, `liveEnabled`.
  - `GET /api/tts/pack` — manifest metadata for the 198-file static pack.
  - `GET /api/tts/cue/:cueId?lang=fr|en|zh&gender=male|female` — returns `audio/mpeg` (backwards-compatible when `gender` omitted → defaults to `female`). Cached by `public/sw.js` in `manhunt-v2.1.0-tts`.
  - `POST /api/tts/speak` — `{ text?, cueId?, lang?, gender?, voiceId? }` (rate-limited: 30 req / 5 min per user).
  - `GET /api/tts/audio/:hash` — serves cached dynamic MP3 by 24-char hex hash (`TTS_HASH_RE`).

### 5.2 Proton Pass CLI & Strict Secrets Hygiene

- To fetch `SPEECHIFY_API_KEY` into local `.env` without ever printing or exposing the key:
  ```bash
  PROTON_PASS_KEY_PROVIDER=fs pass-cli login
  PROTON_PASS_KEY_PROVIDER=fs PROTON_PASS_AGENT_REASON="Sync Speechify API key" ./scripts/sync-speechify-key.sh
  ```
- [scripts/sync-speechify-key.sh](file:///opt/stacks/manhunt/scripts/sync-speechify-key.sh) reads `item.content.extra_fields[].content.Hidden` over stdin into Node (never shell args/stdout) and atomically writes `.env` with `chmod 600`.
- **CRITICAL SECURITY RULES**:
  - **NEVER** print, `cat`, `echo`, log, or post `.env` or any API key / JWT secret / media key / keystore password in terminal output, board messages, commit messages, or docs.
  - **NEVER** commit `.env`, `android/keystore.properties`, `android/*.keystore`, `android/*.jks`, `android/local.env`, or `android/local.properties` (all enforced in `.gitignore` and `android/.gitignore`).

---

## 6. Build, QA & Native Platform Gotchas

### 6.1 Standard Commands

```bash
# Typecheck + production Vite bundle (dist/)
npm run build

# Server unit & integration suite (node --test)
npm run test:server

# Verify all 198 pre-generated Speechify MP3s without calling API
node scripts/generate-tts-pack.mjs --verify-only

# Playwright E2E (Chromium 14-viewport matrix + v2 flows; WebKit iOS)
npm run test:e2e:chromium
npm run test:e2e:webkit

# Regenerate all PWA, Android & iOS icons/splash from unified BrandMark
npm run icons

# Sync dist/ into Android + iOS Capacitor projects
npx cap sync

# Build + verify signed Android release APK (release/Manhunt-Android-v<version>.apk)
source android/local.env && npm run android:apk
```

### 6.2 Android 15 & Capacitor 9 Gotchas

1. **DO NOT add `splashScreen.setOnExitAnimationListener(...)` in `MainActivity.java`**:
   - On Android 12+/15 during WebView GL cold-init, `setOnExitAnimationListener` triggers a `SplashScreenView` parcel transfer that times out (`Activity transferring splash screen timeout` — 2s stall on every boot) and causes cold-restart ANRs (`Waited 5002ms for FocusEvent`).
   - Keep `SplashScreen.installSplashScreen(this)` **before** `super.onCreate()` with `setKeepOnScreenCondition` (`220ms` min / `1400ms` max safety cap) and `@capacitor/splash-screen` neutralized (`launchShowDuration: 0` in `capacitor.config.ts`) so SystemUI fades out natively into `<StartupSplash />`.
2. **KEEP `ManhuntChromeBridge` + ProGuard Rule for Android 15 Light Mode**:
   - On API 35 edge-to-edge (`EdgeToEdge.enable(this)`), Capacitor's `StatusBar.setBackgroundColor()` is a no-op, causing black-on-black unreadable system bars in Light Mode.
   - [MainActivity.java](file:///opt/stacks/manhunt/android/app/src/main/java/app/manhunt/game/MainActivity.java) exposes `@Keep ManhuntChromeBridge` (`window.ManhuntChrome.setChromeColor(hex, lightBars)`) updating `decorView.setBackgroundColor()` and `WindowInsetsControllerCompat` light status/navigation bar flags, invoked by `applyThemeToDocument()` in [src/store/prefs.ts](file:///opt/stacks/manhunt/src/store/prefs.ts).
   - Because `android/app/build.gradle` sets `minifyEnabled true` (R8), **NEVER remove** the `-keep class app.manhunt.game.MainActivity$ManhuntChromeBridge` rules from [android/app/proguard-rules.pro](file:///opt/stacks/manhunt/android/app/proguard-rules.pro).
3. **Toolchain & Verification**:
   - Capacitor 9 requires **JDK 21** (`/usr/lib/jvm/java-21-openjdk-amd64`), **Gradle 9.8.2**, **AGP 9.4.1**, and **Android SDK 37** (`platforms;android-37.0`, `build-tools;37.0.0`, `/opt/android-sdk`).
   - After `npm run android:apk`, verify with `apksigner verify --verbose --print-certs`, `zipalign -c -P 16 4`, and `aapt2 dump badging`.
   - For live native QA on the local **Pixel 7 `manhunt` AVD** (Android 15, API 35): forward a temporary test server via `adb reverse tcp:<port> tcp:<port>` using an isolated `DATA_DIR=/tmp/manhunt-android-qa` (never point QA at production data), inspect WebView via CDP, test gestures with `adb shell input swipe`, and always stop the emulator (`adb emu kill`) and delete temp dirs afterward.

### 6.3 iOS Capacitor 9 & Unsigned IPA Workflow

- Capacitor 9 iOS uses **Swift Package Manager** (`ios/App/CapApp-SPM/Package.swift` + `ios/App/App.xcodeproj`), **NOT** CocoaPods (there is no `Podfile` or `.xcworkspace`).
- On Linux, `npx cap sync ios` copies `dist/` → `ios/App/App/public/` and updates `Package.swift`; static validation verifies `Info.plist` (27 keys, ATS local networking, 7 French usage descriptions), [LaunchScreen.storyboard](file:///opt/stacks/manhunt/ios/App/App/Base.lproj/LaunchScreen.storyboard) (`#080b10`, `144×144pt` `Splash`), and `project.pbxproj`.
- Actual `xcodebuild` compilation runs on GitHub Actions `macos-latest` via [.github/workflows/ios-unsigned-ipa.yml](file:///opt/stacks/manhunt/.github/workflows/ios-unsigned-ipa.yml) (`scripts/package-ios-unsigned.sh --skip-sync --skip-pod-install`) and outputs `release/Manhunt-iOS-unsigned.ipa` (sideloadable via AltStore / SideStore with a free Apple ID, 7-day refresh).
- Remember to keep versions synchronized across `package.json`, `android/app/build.gradle` (`versionCode`/`versionName`), `ios/App/App.xcodeproj/project.pbxproj` (`MARKETING_VERSION`/`CURRENT_PROJECT_VERSION`), and `public/sw.js` cache `VERSION` on releases.

### 6.4 Proxmox LXC 122 Deployment & Backup Runbook

Full details in [docs/DEPLOYMENT.md](file:///opt/stacks/manhunt/docs/DEPLOYMENT.md).

- **Production Topology**:
  `Cloudflare DNS (manhunt.hdbento.com CNAME proxy.hdbento.com — DNS ONLY / gray cloud!)`
  → `OVH VPS 193.70.39.214 (ssh vps-ovh1, Nginx Proxy Manager #23, TLS *.hdbento.com, WebSocket, client_max_body_size 100m, proxy_buffering off, 3600s timeouts)`
  → `WireGuard (10.100.0.2 → 192.168.1.69)`
  → `Proxmox LXC 122 "manhunt" (192.168.1.69:3000, Debian 13, Node 24, systemd manhunt.service, /opt/manhunt)`.
- **DNS Warning**: Never switch Cloudflare to "Proxied" (orange cloud) while the `hdbento.com` zone is set to SSL **Flexible** — NPM forces HTTPS and creates a 301 redirect loop.
- **Standard Update & Health Check**:
  ```bash
  pct exec 122 -- bash -lc 'cd /opt/manhunt && git pull && npm ci --no-audit --no-fund && npm run build && chown -R manhunt:manhunt /opt/manhunt && systemctl restart manhunt'
  pct exec 122 -- systemctl status manhunt --no-pager
  curl -fsS https://manhunt.hdbento.com/api/health
  ```
- **Data + Encryption Key Backup**:
  ```bash
  pct exec 122 -- tar czf /root/manhunt-data-$(date +%F).tar.gz -C /opt/manhunt data
  pct pull 122 /root/manhunt-data-$(date +%F).tar.gz /root/backups/manhunt-data-$(date +%F).tar.gz
  ```
  > **CRITICAL**: Always back up `/opt/manhunt/.env` securely offline alongside `data/`. Without `MEDIA_ENCRYPTION_KEY`, every AES-256-GCM file in `data/uploads/*.enc` is permanently unrecoverable.
