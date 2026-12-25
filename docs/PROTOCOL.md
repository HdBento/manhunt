# Manhunt Wire Protocol & Backwards-Compatibility Specification (`PROTOCOL_VERSION = 2`)

This document defines the authoritative HTTP, Socket.IO, and payload evolution contract for **Manhunt v2.x** (`server/protocol.js`, `server/app.js`, `server/routes.js`, `server/realtime.js`).

> **Core Compatibility Guarantee**: Every Manhunt `v2.x` server (`2.1.0` and all future `2.y.z` releases) MUST remain **100% backwards-compatible** with installed `v2.0.0+` Android APKs, iOS IPAs, and cached PWAs. Players on older `v2.0.0+` native builds must be able to join, play, purchase boosts, chat, use voice, and complete matches alongside `v2.1+` clients without forced reinstalls.

---

## 1. Protocol Constants (`server/protocol.js`)

Single source of truth exported by [server/protocol.js](file:///opt/stacks/manhunt/server/protocol.js):

| Export | Value (v2.1) | Meaning |
| --- | --- | --- |
| `PROTOCOL_VERSION` | `2` | Current wire protocol major version spoken by the server |
| `MIN_SUPPORTED_PROTOCOL` | `2` | Lowest explicit protocol version accepted before `426 Upgrade Required` |
| `MIN_COMPAT_CLIENT_VERSION` | `'2.0.0'` | Oldest client SemVer guaranteed to interoperate cleanly |
| `SERVER_VERSION` | `'2.1.0'` | Resolved from `package.json` when `>= 2.1.0` (otherwise defaults to `'2.1.0'`) |
| `SUPPORTED_PROTOCOLS` | `[2]` | Frozen list of supported protocol versions |
| `SERVER_CAPABILITIES` | 10 capability flags | Advertised feature flags for client progressive enhancement (see §5) |

Helper functions exported by `server/protocol.js`:
- `getProtocolInfo()` → `{ serverVersion, protocolVersion, minClientProtocol, minClientVersion, supportedProtocols, capabilities }`
- `negotiateClientHandshake(meta)` → evaluates HTTP headers or Socket.IO `auth` metadata
- `createProtocolMiddleware()` → Express middleware installed in [server/app.js](file:///opt/stacks/manhunt/server/app.js)

---

## 2. HTTP Wire Contract (`X-Manhunt-*` Headers & Discovery Endpoints)

### 2.1 Request Headers (Optional)

Clients `v2.1+` SHOULD send the following headers on REST requests. Legacy `v2.0.0` clients omit them and are accepted seamlessly.

| Header | Example | Required? | Notes |
| --- | --- | --- | --- |
| `X-Manhunt-Protocol` | `2` | Optional | Integer wire protocol version. Omission is treated as compatible legacy `v2.0.0`. |
| `X-Manhunt-Client-Version` | `2.1.0` | Optional | SemVer string (max 32 chars). Used for `updateRecommended` hints and telemetry. |
| `X-Manhunt-Platform` | `web` \| `android` \| `ios` | Optional | Lowercase client runtime identifier (max 24 chars, defaults to `'unknown'`). |

### 2.2 Response Headers (Always Attached)

`createProtocolMiddleware()` attaches these headers on **every** HTTP response (including `200`, `4xx`, `426`, and `5xx`), and [server/app.js](file:///opt/stacks/manhunt/server/app.js) exposes them through CORS `exposedHeaders` so cross-origin WebViews (`https://localhost`, `capacitor://localhost`) can read them:

| Header | Value |
| --- | --- |
| `X-Manhunt-Server-Protocol` | `2` |
| `X-Manhunt-Min-Protocol` | `2` |
| `X-Manhunt-Server-Version` | `2.1.0` |

`OPTIONS` CORS preflight requests always pass through without protocol rejection.

### 2.3 Discovery Endpoints (`/api/health` & `/api/config`)

Both endpoints spread `getProtocolInfo()` cleanly while preserving the existing `version` key for `v2.0.0` clients:

**`GET /api/health`** (unauthenticated):
```json
{
  "ok": true,
  "name": "manhunt",
  "version": "2.1.0",
  "serverVersion": "2.1.0",
  "protocolVersion": 2,
  "minClientProtocol": 2,
  "minClientVersion": "2.0.0",
  "supportedProtocols": [2],
  "capabilities": [
    "squads",
    "shop_custom",
    "gm_live_rules",
    "gm_bounty",
    "gm_markers",
    "tts_multilang_3",
    "tts_gender",
    "map_3d",
    "offline_map",
    "private_voice"
  ],
  "time": 1798210000000
}
```

**`GET /api/config`** (unauthenticated):
```json
{
  "iceServers": [{ "urls": ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"] }],
  "maxUploadMb": 80,
  "maxHttpBufferMb": 8,
  "version": "2.1.0",
  "serverVersion": "2.1.0",
  "protocolVersion": 2,
  "minClientProtocol": 2,
  "minClientVersion": "2.0.0",
  "supportedProtocols": [2],
  "capabilities": ["squads", "shop_custom", "gm_live_rules", "gm_bounty", "gm_markers", "tts_multilang_3", "tts_gender", "map_3d", "offline_map", "private_voice"],
  "ttsEnabled": true,
  "ttsLiveEnabled": true,
  "ttsPackAvailable": true,
  "ttsDefaultLang": "fr",
  "ttsDefaultGender": "female",
  "ttsLangs": ["fr", "en", "zh"],
  "ttsGenders": ["male", "female"],
  "presets": [],
  "shopCatalog": [],
  "customEmojis": []
}
```

---

## 3. HTTP `426 Upgrade Required` Schema

The server rejects an HTTP request with status **`426 Upgrade Required`** **ONLY** when the client explicitly sends a numeric `X-Manhunt-Protocol` strictly less than `MIN_SUPPORTED_PROTOCOL` (`< 2`, e.g., `0` or `1`).

- Omitted `X-Manhunt-Protocol` → **ALLOWED** (legacy `v2.0.0` compatibility).
- `X-Manhunt-Protocol: 2` → **ALLOWED**.
- `X-Manhunt-Protocol: 3` (future client) → **ALLOWED** (`negotiatedProtocol` clamped to `2`).
- `X-Manhunt-Protocol: 1` or `0` → **REJECTED (`426`)**.

**Exact `426` Response Payload:**
```http
HTTP/1.1 426 Upgrade Required
Content-Type: application/json; charset=utf-8
X-Manhunt-Server-Protocol: 2
X-Manhunt-Min-Protocol: 2
X-Manhunt-Server-Version: 2.1.0
```
```json
{
  "error": "Version de l’application trop ancienne (protocole 1 < 2). Mets à jour Manhunt vers la version 2.0.0 ou supérieure.",
  "code": "upgrade_required",
  "minClientProtocol": 2,
  "minClientVersion": "2.0.0",
  "serverVersion": "2.1.0",
  "protocolVersion": 2
}
```

Clients receiving HTTP `426` with `code === 'upgrade_required'` should raise a typed `UpgradeRequiredError` (wired in `src/lib/api.ts` + `src/lib/protocol.ts`) and present a clear update prompt referencing `minClientVersion` instead of retrying in a tight loop.

---

## 4. Socket.IO Handshake & `server:welcome` Contract

Implemented in [server/realtime.js](file:///opt/stacks/manhunt/server/realtime.js).

### 4.1 Client Handshake (`socket.handshake.auth`)

Clients connect with `auth` (header values `X-Manhunt-*` are also accepted as fallbacks):

```ts
io(serverUrl, {
  auth: {
    token: jwtToken,                  // Required
    protocolVersion: 2,               // Optional (omitted by v2.0.0 clients)
    clientVersion: '2.1.0',           // Optional SemVer
    platform: 'android',              // Optional: 'web' | 'android' | 'ios'
    capabilities: ['map_3d', 'offline_map'], // Optional string[] (max 40 entries, 48 chars each)
  },
  transports: ['websocket', 'polling'],
});
```

Server middleware runs `negotiateClientHandshake(...)` **before** JWT validation and stores `socket.data.clientMeta`:
```json
{
  "protocolVersion": 2,
  "negotiatedProtocol": 2,
  "clientVersion": "2.1.0",
  "platform": "android",
  "capabilities": ["map_3d", "offline_map"],
  "legacyV200": false
}
```

### 4.2 Socket Rejection (`protocolVersion < 2`)

If `auth.protocolVersion` (or `X-Manhunt-Protocol`) is explicitly `< 2`, the connection is rejected during the Socket.IO middleware phase (`connect_error`):

```ts
err.message // localized upgrade message
err.data = {
  code: 'upgrade_required',
  minClientProtocol: 2,
  minClientVersion: '2.0.0',
  serverVersion: '2.1.0',
  protocolVersion: 2,
}
```

### 4.3 `server:welcome` Event

Immediately upon `connection`, the server emits `server:welcome` to the socket:

```json
{
  "serverVersion": "2.1.0",
  "protocolVersion": 2,
  "negotiatedProtocol": 2,
  "minClientProtocol": 2,
  "minClientVersion": "2.0.0",
  "supportedProtocols": [2],
  "capabilities": [
    "squads",
    "shop_custom",
    "gm_live_rules",
    "gm_bounty",
    "gm_markers",
    "tts_multilang_3",
    "tts_gender",
    "map_3d",
    "offline_map",
    "private_voice"
  ],
  "updateRecommended": false
}
```

### 4.4 Negotiation Decision Matrix (`negotiateClientHandshake`)

| Client `protocolVersion` | Client `clientVersion` | `ok` | `negotiatedProtocol` | `legacyV200` | `updateRecommended` | Behavior |
| --- | --- | --- | --- | --- | --- | --- |
| *(omitted)* | *(omitted)* | `true` | `2` | `true` | `false` | Legacy `v2.0.0` client connects cleanly |
| `2` | `'2.0.0'` | `true` | `2` | `false` | `true` | Compatible; optional non-blocking update banner |
| `2` | `'2.1.0'` | `true` | `2` | `false` | `false` | Fully current |
| `3` (future) | `'3.0.0'` | `true` | `2` | `false` | `false` | Future client clamps down to protocol `2` |
| `1` or `0` | `'1.0.1'` | `false` | `null` | `false` | `true` | Rejected (`426` HTTP / `connect_error` `upgrade_required`) |

---

## 5. Capability Negotiation (`SERVER_CAPABILITIES`)

Clients should check `capabilities.includes('<flag>')` (from `GET /api/config` or `server:welcome`) before rendering controls that rely on newer server features, gracefully hiding or degrading them when connected to an older `v2.0.0` server:

| Capability | Introduced | Wire Surface |
| --- | --- | --- |
| `squads` | v2.0 | `squad:*` events, `lobby:autoAssign`, `settings.{hunterGroupNoSplit,hiderGroupNoSplit}` |
| `private_voice` | v2.0 | Multi-room `voice:join` (`global`, `hiders`, `seekers`, `squad`, `gm`), `voice:force-leave` |
| `shop_custom` | v2.1 | `gm:updateShop`, `settings.{shopOpen,shopConfig}`, `SHOP_PRESETS`, `player.shopLocked`, `remainingGlobalStock` |
| `gm_live_rules` | v2.1 | `gm:updateRules` (28 whitelisted `LIVE_RULE_KEYS` hot-updated mid-game), `gm:bulkAction` |
| `gm_bounty` | v2.1 | `gm:setBounty`, `state.bounties[]`, capture bonus payout |
| `gm_markers` | v2.1 | `gm:placeMarker`, `gm:removeMarker`, `gm:clearMarkers`, audience-filtered `state.gmMarkers[]` |
| `tts_multilang_3` | v2.1 | Trilingual `fr` / `en` / `zh` cues + `GET /api/tts/pack` (198 pre-generated MP3s) |
| `tts_gender` | v2.1 | `male` (`wyatt_32`) / `female` (`geffen_32`) voice selection on `settings.ttsVoiceGender`, `/api/tts/cue/:cueId?gender=`, `POST /api/tts/speak`, `gm:announce`, `tts:play` |
| `map_3d` | v2.1 | Client-side MapLibre GL JS 3D buildings/pitch/bearing capability advertisement |
| `offline_map` | v2.1 | Client-side Cache Storage play-area pre-download + SW offline tile/TTS caching advertisement |

---

## 6. Additive Evolution Checklist & Rules

Follow this checklist for **every** backend or frontend change under `PROTOCOL_VERSION = 2`:

### Server Rules (Producer)
- [ ] **Additive fields only**: New properties on `GameState`, `Me`, `Player`, `ShopBoostDef`, `GameSettings`, `/api/config`, `/api/health`, and socket payloads MUST be appended with backwards-compatible defaults.
- [ ] **Never remove or rename** existing keys, socket event names, or REST paths within protocol `2`.
- [ ] **Preserve legacy inputs**:
  - `settings.boostPrices` and `settings.shopPriceMultiplier` continue to work alongside `settings.shopConfig` (precedence: `shopConfig[kind].price` → `boostPrices[kind]` → `basePrice * shopPriceMultiplier`).
  - `GET /api/tts/cue/:cueId?lang=fr` omitting `gender` resolves cleanly to `DEFAULT_TTS_GENDER` (`'female'`).
  - `lobby:updateSettings` and `POST /api/games` omitting `shopOpen`, `shopConfig`, or `ttsVoiceGender` normalize to safe defaults (`true`, `{}`, `'female'`).
- [ ] **Standard Socket Ack Envelope**: Every acknowledged socket event MUST respond with `{ ok: true, ...data }` or `{ ok: false, error: string, code?: string }`.
- [ ] **Advertise new features**: Add a new string flag to `SERVER_CAPABILITIES` in `server/protocol.js` whenever introducing a new optional feature surface.
- [ ] **When to bump `PROTOCOL_VERSION` to `3`**: ONLY when an unavoidable breaking change removes/changes required wire semantics. Even then, keep `MIN_SUPPORTED_PROTOCOL = 2` with a dual-protocol adapter if `v2.x` native clients are still active.

### Client Rules (Consumer)
- [ ] **Defensive optional reads**: Always treat newly added server fields (`state.bounties`, `state.gmMarkers`, `shopCatalog[].remainingGlobalStock`, `ev.gender`) as optional (`?? []`, `?? true`, `?? 'female'`).
- [ ] **Graceful unknown enums**:
  - Unknown `ShopBoostKind` → fall back to `def.fallbackIcon` / `def.label` without throwing.
  - Unknown `TtsCueId` → play `ev.audioUrl` if provided, else speak `ev.text` via browser TTS.
  - Unknown `GameEvent.type` → render default journal icon + `event.message`.
  - Unknown `gmMarkers[].kind` → fall back to `📌` (`info`).
- [ ] **Never require `server:welcome`**: When connected to an older `v2.0.0` server that does not emit `server:welcome` or `capabilities`, assume baseline `v2.0.0` features (`squads`, `private_voice`, standard shop/GM/TTS) and hide `v2.1`-only UI cleanly.

---

## 7. `v2.0.0` Compatibility Verification Matrix

Every row below is verified automatically by `npm run test:server` (specifically [server/tests/protocol-compat.test.js](file:///opt/stacks/manhunt/server/tests/protocol-compat.test.js), [server/tests/tts.test.js](file:///opt/stacks/manhunt/server/tests/tts.test.js), and [server/tests/v2-gm-squads-voice.test.js](file:///opt/stacks/manhunt/server/tests/v2-gm-squads-voice.test.js)):

| Test Scenario | Simulated Client | Expected Server Result | Automated Test |
| --- | --- | --- | --- |
| Unit negotiation edge cases | `{}`, `v2.0.0`, `v2.1.0`, `v3.0.0`, `v1.0.1` | Correct `ok`, `negotiatedProtocol`, `legacyV200`, `updateRecommended`, `code: 'upgrade_required'` | `protocol-compat.test.js` #1 |
| Headerless HTTP `/api/config` | Legacy `v2.0.0` (no `X-Manhunt-*`) | `200 OK`, server sends `X-Manhunt-Server-Protocol: 2`, `X-Manhunt-Min-Protocol: 2`, `X-Manhunt-Server-Version`, full `capabilities` | `protocol-compat.test.js` #2 |
| Explicit `v2.0.0` & future `v3` HTTP headers | `X-Manhunt-Protocol: 2` / `3` | `200 OK` on `/api/health` and `/api/config` | `protocol-compat.test.js` #2 |
| Outdated HTTP protocol | `X-Manhunt-Protocol: 1` or `0` | `426 Upgrade Required` with structured `{ error, code: 'upgrade_required', minClientProtocol: 2, minClientVersion: '2.0.0', serverVersion, protocolVersion }` + server headers | `protocol-compat.test.js` #2 |
| Outdated Socket.IO handshake | `auth: { token, protocolVersion: 1 }` | `connect_error` with `err.data.code === 'upgrade_required'`, `minClientProtocol: 2`, `minClientVersion: '2.0.0'` | `protocol-compat.test.js` #3 |
| Legacy `v2.0.0` Socket.IO connect | `auth: { token }` only | Connects cleanly, receives `server:welcome` (`protocolVersion: 2`, `updateRecommended: false`, all 10 `capabilities`) | `protocol-compat.test.js` #3 |
| Explicit `v2.0.0` vs `v2.1.0` Socket.IO | `clientVersion: '2.0.0'` vs `'2.1.0'` | Both connect cleanly; `updateRecommended` is `true` for `'2.0.0'` and `false` for `'2.1.0'` | `protocol-compat.test.js` #3 |
| Full end-to-end match on legacy `v2.0.0` payloads | Legacy `boostPrices: { ghost: 55 }`, no `shopConfig`, no `shopOpen`, no `ttsVoiceGender`, no headers | Game creation, join, start, GPS update, `shop:buy` (`55` coins), `boost:activate`, `ping:send`, `tag:attempt`, `tag:accept`, auto-end (`seekers` win) all succeed | `protocol-compat.test.js` #4 |
| Trilingual + gendered TTS settings | `ttsLang: 'zh'`, `ttsVoiceGender: 'male'`, `gm:announce` `gender: 'female'` | `tts:play` propagates `lang: 'zh'` + Chinese text + `gender`; `GET /api/tts/cue/:cueId?lang=fr` without `gender` still returns valid `200 audio/mpeg` | `protocol-compat.test.js` #5, `tts.test.js` |
| Live GM `v2.1` controls & fair-play privacy | `gm:updateShop`, `gm:updateRules`, `gm:setBounty`, `gm:placeMarker`, `gm:bulkAction` | Live stock/price/role enforcement, bounty payout on confirmed tag, audience-filtered markers, playing host never receives enemy GPS/decoys/chest rewards | `v2-gm-squads-voice.test.js` |
