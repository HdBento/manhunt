# MANHUNT — Traque urbaine

**Le cache-cache grandeur nature, transformé en jeu tactique temps réel.**  
Web app PWA installable, APK Android signé et IPA iOS non signé (sideloadable sans compte développeur à 99 $) — un seul serveur Node.js auto-hébergé pour toute la partie.

**🌍 En ligne : [https://manhunt.hdbento.com](https://manhunt.hdbento.com)** · **GitHub : [HdBento/manhunt](https://github.com/HdBento/manhunt)** · **APK : [Manhunt-Android-v1.0.1.apk](release/Manhunt-Android-v1.0.1.apk)** · **IPA non signé : [Manhunt-iOS-unsigned.ipa](release/Manhunt-iOS-unsigned.ipa)**

<p align="center">
  <img src="docs/screenshots/matrix-iphone-se-375x667-active-hider.jpg" width="260" alt="Manhunt mobile — partie en cours" />
  <img src="docs/screenshots/desktop-live-stream.jpg" width="560" alt="Manhunt desktop — console GM et flux vidéo" />
</p>
<p align="center">
  <img src="docs/screenshots/desktop-history-replay.jpg" width="560" alt="Manhunt — replay du tracé" />
  <img src="docs/screenshots/desktop-profile-night.jpg" width="260" alt="Manhunt — mode nuit" />
</p>

---

## Sommaire

- [Fonctionnalités](#fonctionnalités)
- [Applications par plateforme](#applications-par-plateforme)
- [Démarrage rapide](#démarrage-rapide)
- [Configuration & production](#configuration--production)
- [Architecture](#architecture)
- [Sécurité & vie privée](#sécurité--vie-privée)
- [Tests & preuves](#tests--preuves)
- [Documentation](#documentation)
- [Limites connues](#limites-connues)

---

## Fonctionnalités

Toutes les fonctionnalités demandées sont implémentées et couvertes par des tests (voir la matrice détaillée dans [`docs/FEATURES.md`](docs/FEATURES.md)).

| Domaine | Ce que ça fait |
| --- | --- |
| 🎯 **Pings sur mesure** | Mode **précis** (point exact) ou **imprécis** (zone floue), **fréquence** réglable (10 s → 180 s), **rayon** réglable (20 → 500 m), ping manuel avec **note + photo** chiffrée, pings forcés par le GM. |
| 🗺️ **Carte & périmètre** | Carte **Esri World Dark Gray Canvas** (sombre, sans clé API), **zone de jeu** (centre + rayon 100 m → 5 km), **hub de départ**, **point de rassemblement**, placement par GPS ou clic sur la carte, **tracés de parcours** en direct et replay complet en fin de partie. |
| 📱 **Duo GPS (2 téléphones)** | Deux joueurs forment un binôme avec un **code à 4 caractères** : quand leurs téléphones sont à moins de 40 m, le serveur **fusionne leurs mesures GPS** (moyenne pondérée par la précision) et améliore la précision (`±6 m` au lieu de `±8 m` dans les tests) ; les pings utilisent la position fusionnée. |
| 🎥 **Vidéo sécurisée** | **Flux GM en direct** (toggles « Direct »), **caméra d'urgence automatique** en cas de danger, **preuves vidéo enregistrées** et **photos de ping** stockées **chiffrées AES-256-GCM** sur le serveur. |
| 🎬 **Kit terrain (`/field-kit/`)** | Compagnon statique hors-ligne (sans compte) pour filmer la manche : chrono de manche, tirage secret des rôles, tags + timeline de montage (`CAM` / `ROUND` / `CLOCK`), et **enregistreur POV 1080p avec HUD incrusté** (9:16 ou 16:9, `.mp4`/`.webm`). Service worker et cache dédiés, installable sur Android et iPhone. |
| ⚡ **Boosts** | Apparaissent **dans le périmètre de jeu** : 📡 Radar et 🎯 Verrou pour les chasseurs, 👻 Fantôme et 🎭 Leurre pour les cacheurs. Ramassage au contact (12 m), effets réels vérifiés côté serveur. |
| 🆘 **Danger & blessure** | Bouton **Danger** (ou **Blessure**) : met le jeu en **pause**, **révèle toutes les positions**, demande les **caméras d'urgence** vers le GM et calcule un **point de rendez-vous au centroïde** des joueurs (borné dans la zone). Itinéraire externe en un tap. |
| 🏁 **Hub & fin de partie** | Départ depuis le **hub**, **point de réunion** à la fin, résumé de manche, statistiques, **replay des tracés** de tous les joueurs et **historique** persistant. |
| 🏷️ **Tags & contestation** | Un chasseur touche un cacheur (distance vérifiée serveur ≤ rayon de tag) : le cacheur **devient chasseur**. Il peut **accepter** ou **contester** (retour cacheur provisoire) ; le **GM arbitre**. Sans GM, la contestation est acceptée automatiquement. |
| 🛡️ **Règles anti-triche** | **Anti-camping** (immobile = position révélée précisément), **anti-boucle** (tourner en rond **rétrécit le rayon du ping** de 35 % par boucle), **limite de hauteur** (altitude GPS au-dessus du hub), **hors zone** signalé au GM. |
| 💓 **Battement de cœur** | Les cacheurs entendent un **battement de cœur** (son + vibration + vignette rouge) qui s'accélère quand un chasseur approche ; distance approximative affichée. |
| 🎭 **Taunts** | 10 emojis avec **sons synthétisés** (WebAudio) diffusés à toute la partie. |
| 💬 **Chat** | Canaux **Général**, **Cacheurs**, **Chasseurs** et **GM** avec permissions strictes côté serveur et historique. |
| 🎙️ **Voice chat** | Salon vocal **WebRTC pair-à-pair** (mesh), micro mute / sourdine, indicateur de connexion par pair. STUN par défaut, TURN configurable. |
| 👥 **Amis, groupes & profils** | Comptes, recherche de joueurs, demandes d'amis, **groupes** avec code d'invitation et **chat de groupe** temps réel, présence en ligne, avatars/couleurs. |
| 🖼️ **Photos de profil** | **Gravatar** automatique via l'e-mail (hash SHA-256, e-mail jamais exposé), **import PNG / GIF animé / JPEG / WebP** (5 Mo max, validation par magic bytes), suppression, sinon **avatar de base** (emoji + couleur). Affichées dans les listes, chats, salons, pins de carte et historique. |
| 🔐 **Mots de passe** | Formulaires **Connexion** et **Inscription** séparés (`method=post`, `action`, `name`, `autocomplete="username"`, `current-password` / `new-password`, `email`) pour une détection fiable par Bitwarden, 1Password, Chrome, iCloud Keychain. |
| 👑 **Game Master** | Console GM : vision temps réel de tous, flux caméra, pings ciblés, boosts, pause, arbitrage des tags, fin de partie, réglages en direct. **1 seul GM** ; un **cacheur peut devenir GM** si le GM l'autorise. Le **GM est toujours visible sur la carte**. |
| 🌙 **Mode nuit** | Thème rouge/ambre tamisé (interface + carte), activable partout. |
| 📴 **Hors-ligne** | **PWA** avec service worker (shell + tuiles de carte en cache), **dernier état de partie consultable hors-ligne**, reconnexion automatique. |
| 🧭 **Boussole** | Boussole sur la carte (DeviceOrientation, permission iOS gérée), activable/masquable. |
| 📊 **Réglages complets** | Ping, zone, hub, rassemblement, cachette, tags, durée max, anti-camping, anti-boucle, hauteur, boosts, battement de cœur, contestation, GM cacheur, caméra d'urgence. |

---

## Applications par plateforme

| Plateforme | Livrable | Statut |
| --- | --- | --- |
| 🌐 **Web / PWA** | **[https://manhunt.hdbento.com](https://manhunt.hdbento.com)** — installable (manifest + service worker), fonctionne hors-ligne | ✅ Testée Chromium (14 tailles d'écran) + WebKit/Safari (3 iPhone) + smoke test sur le domaine public |
| 🤖 **Android** | [`release/Manhunt-Android-v1.0.1.apk`](release/Manhunt-Android-v1.0.1.apk) — **6,4 Mo**, package `app.manhunt.game`, version **1.0.1** (versionCode 2), signé (v2), minSdk 26, targetSdk 37 | ✅ Compilé, vérifié `apksigner`/`aapt2`, **testé sur téléphone réel Xiaomi 14 Ultra (Android 17 / HyperOS)** + émulateur Android 15 ; téléchargeable sur `https://manhunt.hdbento.com/downloads/Manhunt-Android-v1.0.1.apk` |
| 🍎 **iPhone** | **PWA** (recommandé : Safari → Partager → Sur l'écran d'accueil) **ou** [`release/Manhunt-iOS-unsigned.ipa`](release/Manhunt-iOS-unsigned.ipa) — **IPA non signé** construit avec succès par GitHub Actions macOS, à installer avec **AltStore/SideStore** et un Apple ID gratuit | ✅ Workflow iOS **vert** (run #51662719662, 3 min 17 s), binaire `App` + assets web (bundle identique au `dist/`) vérifiés ; tests UI via **WebKit/Safari** ; signature gratuite/AltStore à faire côté iPhone |
| 🖥️ **Serveur** | Node.js 24 + Express 5 + Socket.IO 4 + SQLite (better-sqlite3) — en ligne sur `manhunt.hdbento.com` | ✅ **41 tests d'intégration** |

**APK Android** : téléchargeable depuis l'app (Profil → Application → APK) ou sur `https://manhunt.hdbento.com/downloads/Manhunt-Android-v1.0.1.apk`.  
SHA-256 (APK v1.0.1) : `2d0f6508c7848c74c75e36be9d4778b58d5c4c8d9c6ac32e93ec41e072c20185` (6 665 148 octets).  
SHA-256 (IPA non signé) : `b1b783d03368ce06cba89681ca35767be900884bc73131a490be187c04510147` (3 340 452 octets) — reconstruit automatiquement à chaque push touchant le frontend (dernier run GitHub Actions #51662719662, 3 min 17 s).

> **Nouveautés v1.0.1** : splash natif Android 12+ centré et non étiré (fini le bitmap plein écran déformé et l'écran figé au démarrage), plus de clavier ouvert automatiquement au lancement, zones sûres (encoche/barre d'état) respectées sur les écrans Connexion/Inscription/Configuration serveur.
>
> Au premier lancement de l'app native, saisis l'adresse du serveur : `https://manhunt.hdbento.com` (ou `http://192.168.1.20:3000` sur le même Wi-Fi). L'app embarque tout le jeu et se connecte ensuite à ce serveur.

Guide natif complet (permissions, signature, sideload iOS sans 99 $, AltStore, workflow) : [`docs/NATIVE.md`](docs/NATIVE.md).

---

## Démarrage rapide

**Déjà en ligne** : ouvre **[https://manhunt.hdbento.com](https://manhunt.hdbento.com)** sur ton téléphone ou ton PC, crée ton profil et lance une partie. Les apps natives se connectent à cette même adresse.

**Prérequis** : Node.js **24+** (Capacitor 9 l'exige), npm. Pour construire l'APK : JDK 21 + Android SDK (déjà installés sur cette machine, voir `docs/NATIVE.md`).

```bash
npm install
cp .env.example .env          # définis JWT_SECRET et MEDIA_ENCRYPTION_KEY

# Développement (API :3000 + Vite :5173 avec proxy)
npm run dev

# Production locale
npm run build
npm start                     # http://localhost:3000
```

- **Caméra / micro / géolocalisation / service worker** exigent un **contexte sécurisé** : `http://localhost` fonctionne en local, mais pour les téléphones il faut **HTTPS** (Caddy/Nginx/Traefik) ou utiliser l'APK avec un serveur LAN HTTP.
- **Jouer sur téléphone en LAN** : le serveur écoute sur `0.0.0.0:3000`. Autorise le port 3000 dans le pare-feu, puis les joueurs ouvrent `http://IP-DU-PC:3000` (web) ou configurent cette adresse dans l'APK. Pour la caméra/micro en web sur téléphone, passe par HTTPS (ex. Caddy + domaine, ou tunnel).
- **Créer une partie** : Profil créé → « Créer une partie » → partage le code à 6 caractères ou le lien `https://ton-serveur/?join=CODE`.
- **Kit terrain compagnon** : [`https://manhunt.hdbento.com/field-kit/`](https://manhunt.hdbento.com/field-kit/) (fichiers dans `public/field-kit/`, copiés dans `dist/field-kit/` par `npm run build`). Sans compte ni serveur : chrono, rôles secrets, tags, notes de montage et caméra POV avec HUD incrusté, hors-ligne après le premier chargement. Android : Chrome ⋮ → Ajouter à l'écran d'accueil ; iPhone : Safari → Partager → Sur l'écran d'accueil. Le service worker racine ignore `/field-kit/` pour laisser le kit gérer son propre cache.

### Commandes utiles

| Commande | Rôle |
| --- | --- |
| `npm run dev` | Serveur + frontend Vite en développement |
| `npm run build` | Type-check TypeScript + build web dans `dist/` |
| `npm start` | Serveur de production (sert `dist/`, l'API, Socket.IO et `/downloads`) |
| `npm run test:server` | 41 tests d'intégration backend (Node test runner) |
| `npm run test:e2e` | 20 tests Playwright (Chromium + WebKit iPhone) |
| `npm run test` | Tests serveur + E2E |
| `npm run android:apk` | Build web + sync Capacitor + APK release signé + vérification |
| `npm run cap:sync` | Synchronise `dist/` vers Android et iOS |
| `npm run icons` | Régénère toutes les icônes/splashes (web + natives) |

---

## Configuration & production

Copie `.env.example` en `.env` :

| Variable | Description |
| --- | --- |
| `JWT_SECRET` | Secret de signature des sessions (48+ caractères aléatoires) |
| `MEDIA_ENCRYPTION_KEY` | Clé AES-256-GCM des médias (64 hex ou passphrase) |
| `DATA_DIR` | Dossier SQLite + `uploads/` chiffrés (défaut `./data`) |
| `MEDIA_MAX_MB` | Taille max d'un média (défaut 80 Mo) |
| `TURN_URL`, `TURN_USERNAME`, `TURN_CREDENTIAL` | Serveur TURN pour le vocal derrière NAT strict (optionnel) |
| `ICE_SERVERS` | JSON complet des serveurs ICE (optionnel) |
| `PUBLIC_URL` | URL publique (optionnel) |

**Reverse proxy HTTPS** : exemple Caddy dans [`Caddyfile.example`](Caddyfile.example) (certificat automatique Let's Encrypt, WebSocket transparent).

```bash
caddy run --config Caddyfile
```

**Docker** (image de production + volume persistant) :

```bash
cp .env.example .env   # renseigne les secrets
docker compose up -d --build
```

**Sauvegardes** : sauvegarde `DATA_DIR` (base `manhunt.db` + `uploads/*.enc`). Sans `MEDIA_ENCRYPTION_KEY`, les vidéos chiffrées sont irrécupérables.

**Carte** : tuiles **Esri World Dark Gray Canvas** (`server.arcgisonline.com`, sans clé API, attribution Esri obligatoire) avec zoom natif 16 puis sur-zoom Leaflet jusqu'à 19. Les tuiles OSM bénévoles ne sont plus utilisées (elles renvoyaient des **403 Access blocked** sur le domaine). Pour un usage à très grande échelle, remplace `DARK_TILES` dans `src/components/TrailMap.tsx` par ton propre serveur de tuiles.

### Déploiement en ligne (`manhunt.hdbento.com`)

| Brique | Détail |
| --- | --- |
| **DNS** | Cloudflare zone `hdbento.com` — `manhunt.hdbento.com` CNAME `proxy.hdbento.com` (DNS only : le proxy externe NPM termine TLS avec le certificat wildcard `*.hdbento.com`) |
| **Proxy externe (NPM)** | Nginx Proxy Manager sur le VPS OVH (`193.70.39.214`, conteneur `npm-npm-1`) — proxy host #23 : `https://manhunt.hdbento.com` → `http://192.168.1.69:3000`, WebSocket + HTTP/2 + HSTS + `client_max_body_size 100m` |
| **LXC applicatif** | Proxmox LXC **122** `manhunt` — Debian 13, IP `192.168.1.69`, Node 24, systemd `manhunt.service`, code dans `/opt/manhunt`, données `/opt/manhunt/data` |
| **Lien réseau** | Le VPS joint le LXC via le tunnel WireGuard existant (`10.100.0.2` → `192.168.1.69:3000`) |
| **Mise à jour** | `pct exec 122 -- bash -lc 'cd /opt/manhunt && git pull && npm ci && npm run build && chown -R manhunt:manhunt /opt/manhunt && systemctl restart manhunt'` |

Détails d'exploitation (secrets, sauvegardes, logs, dépannage) : [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md).

---

## Architecture

```
┌────────────────────────┐        HTTPS / WSS        ┌──────────────────────────────────┐
│  Web PWA (React/Vite)  │◄─────────────────────────►│  Node.js 24 — Express + Socket.IO │
│  APK Android (Capacitor)│                          │  ┌────────────────────────────┐  │
│  iOS (Capacitor/WebKit) │                          │  │ GameManager (temps réel)   │  │
└──────────┬─────────────┘                          │  │ pings · boosts · tags · GM │  │
           │ getUserMedia / WebRTC (P2P)             │  │ danger · anti-camping ...  │  │
           ▼                                         │  └─────────────┬──────────────┘  │
   Caméra / micro / GPS                              │  SQLite (comptes, parties, chat,  │
   WebAudio / WebRTC mesh ◄───── SDP/ICE via serveur │  historique) + uploads AES-256-GCM│
                                                     └──────────────────────────────────┘
```

- **Frontend** : React 19, TypeScript, Vite 8, Zustand, Leaflet + **Esri Dark Gray Canvas**, Socket.IO client, WebRTC, MediaRecorder, WebAudio, Service Worker.
- **Backend** : Node.js 24 ESM, Express 5, Socket.IO 4, better-sqlite3, JWT, bcryptjs, multer, zod, express-rate-limit.
- **Temps réel** : le serveur est **autoritaire** (rôles, distances de tag, pings, boosts, timers, règles) et **taille l'état par joueur** : un chasseur ne reçoit jamais les positions live des cacheurs, un cacheur ne reçoit jamais celles des chasseurs (sauf révélation en pause/fin), le GM voit tout et sa position est toujours visible.
- **Médias** : les photos/vidéos sont chiffrées côté serveur (AES-256-GCM, IV + tag d'authentification) et servies uniquement aux ayants droit (uploader, GM, chasseurs pour les photos de ping, tous à la fin).
- **Flux GM** : la caméra produit des clips WebM/MP4 autonomes de ~2,2 s relayés par Socket.IO aux managers (lecture quasi-live dans la console GM, ~2 s de latence).
- **Persistance** : les parties en cours sont sauvegardées régulièrement et rechargées au redémarrage du serveur ; les parties terminées alimentent l'historique.

Arborescence :

```
server/              API, Socket.IO, GameManager, tests d'intégration (41)
src/                 Frontend React/TypeScript
  screens/           Auth, Accueil (Jouer/Amis/Groupes/Historique/Profil), Partie
  game/              Panneaux de jeu, réglages, chat, GM, vocal, modales, contexte
  components/        UI, MapView Leaflet, TrailMap, ErrorBoundary
  lib/               API, socket, géoloc, boussole, caméra, sons, format
  styles/            Design system (dark + mode nuit), composants, jeu, responsive
public/              manifest PWA, service worker, icônes, favicon
tests/e2e/           Tests Playwright (fonctionnel, PWA, matrice visuelle, WebKit iOS)
android/ ios/        Projets Capacitor 9 (APK signé + projet Xcode/SPM)
resources/           Icônes et splashes sources
release/             Manhunt-Android-v1.0.1.apk (v1.0.0 conservé pour les anciens liens), Manhunt-iOS-unsigned.ipa
docs/                FEATURES.md, TEST-REPORT.md, NATIVE.md, captures (screenshots/)
```

---

## Sécurité & vie privée

- Mots de passe hachés **bcrypt**, sessions **JWT** (30 jours), rate-limit sur l'authentification.
- **Autorisation serveur** sur chaque événement Socket.IO et route REST (rôles, canaux de chat, tags, réglages, médias, vocal, flux).
- **Médias chiffrés au repos** (AES-256-GCM), stockage hors web root, `X-Content-Type-Options: nosniff`, types MIME whitelistés, noms de fichiers générés.
- **XSS** : rendu React échappé ; les marqueurs Leaflet sont construits via des nœuds DOM (`textContent`), jamais par concaténation HTML.
- **Validation** : coordonnées, tailles, textes, réglages bornés côté serveur ; upload limité (80 Mo par défaut).
- **Vocal** : audio pair-à-pair WebRTC (aucun enregistrement serveur), signalisation relayée par Socket.IO.
- **Recommandations prod** : secrets forts, HTTPS/WSS obligatoire, remplacer le keystore de démo avant diffusion publique, restreindre l'accès au serveur (pare-feu/VPN), sauvegardes chiffrées de `DATA_DIR`.
- Le keystore de démonstration (`android/manhunt-release.keystore`, mot de passe documenté dans `docs/NATIVE.md`) sert à produire un APK installable immédiatement ; **génère ton propre keystore** pour une distribution publique.

---

## Tests & preuves

Dernière exécution complète (24 décembre 2026) :

| Suite | Résultat |
| --- | --- |
| `npm run test:server` — **41 tests** d'intégration (auth, amis, groupes, lobby, vie privée, pings, médias chiffrés, boosts, tags, danger, règles, duo GPS, vocal, flux, historique, persistance, **profils/Gravatar/avatars PNG-GIF-JPEG-WebP, socket frais**) | ✅ **41 / 41** |
| `npm run test:e2e` — Playwright Chromium : 3 scénarios fonctionnels (dont **mots de passe + avatars + Gravatar**) + **14 tailles d'écran** (auth, accueil, salon, partie active, fin de partie) | ✅ **17 / 17** |
| Playwright **WebKit (Safari)** : 3 iPhone (SE, 14 Pro, 15 Pro Max) — auth, accueil, salon, partie active, fin, historique | ✅ **3 / 3** |
| **Smoke test production v1.0.1** sur `https://manhunt.hdbento.com` (Chromium mobile + WebKit iPhone) : version 1.0.1, service worker `manhunt-v1.0.1`, aucun champ focus au chargement, APK v1.0.1 servi, 0 erreur | ✅ **0 erreur console / 0 réponse ≥ 400** |
| **Smoke test production** (v1.0.0) sur `https://manhunt.hdbento.com` : inscription, upload avatar, salon, tuiles Esri (16 chargées, 0 erreur), WebSocket WSS, ping, taunt, pause danger | ✅ **0 erreur console / 0 réponse ≥ 400** |
| **Android natif — téléphone réel** Xiaomi 14 Ultra (Android 17 / HyperOS, 1440×3200) : APK release v1.0.1 — splash natif centré non étiré (500 ms min), démarrage sans clavier, première config serveur sans clavier puis persistance, erreur de connexion via production, safe-area | ✅ **validé via adb** (captures avant/après dans `docs/screenshots/phone-*`) |
| Android natif — émulateur Android 15 (Pixel 7), APK release installé : parcours complet (serveur, inscription, géoloc native, salon, ping, taunt, chat, duo, reprise à froid) **puis smoke final** (setup serveur, inscription, upload avatar PNG en blob, salon, **12 tuiles Esri / 0 bloquée**) | ✅ **validé via WebView DevTools** |
| Build Android release + CI iOS | ✅ APK signé v2 v1.0.1 reconstruit (hash ci-dessus) ; workflow GitHub Actions **iOS unsigned IPA : succès** |

Rapport détaillé (méthodologie, matrice des 14 viewports, logs, captures, limites) : [`docs/TEST-REPORT.md`](docs/TEST-REPORT.md).  
Rapport HTML Playwright : `playwright-report/index.html` (régénéré à chaque exécution).

---

## Documentation

- [`docs/FEATURES.md`](docs/FEATURES.md) — correspondance point par point avec la demande + détails d'implémentation.
- [`docs/TEST-REPORT.md`](docs/TEST-REPORT.md) — résultats de tests, matrice d'affichage, preuves Android/WebKit, limites.
- [`docs/DEPLOYMENT.md`](docs/DEPLOYMENT.md) — infrastructure en ligne (Cloudflare, NPM, LXC 122, WireGuard), mises à jour, sauvegardes.
- [`docs/NATIVE.md`](docs/NATIVE.md) — build Android/iOS, signature, sideload iOS sans compte payant, dépannage.
- [`docs/NATIVE-BUILD-LOG.md`](docs/NATIVE-BUILD-LOG.md) — journal de construction natif.
- [`docs/screenshots/`](docs/screenshots/) — 141 captures (matrice complète, scénarios, Android natif, WebKit, production, téléphone réel avant/après correctif).

---

## Limites connues

- **iOS** : l'IPA **non signé** est désormais construit automatiquement par GitHub Actions macOS ([`release/Manhunt-iOS-unsigned.ipa`](release/Manhunt-iOS-unsigned.ipa)) ; il reste à le **signer avec ton Apple ID gratuit** via AltStore/SideStore (renouvellement 7 jours) ou Xcode. Pour la majorité des utilisateurs iPhone, la **PWA** reste la voie recommandée (plein écran, hors-ligne, caméra, micro, aucune expiration).
- **Android** : l'APK release v1.0.1 a été validé sur un **téléphone physique Xiaomi 14 Ultra** (Android 17 / HyperOS, 1440×3200) via adb : démarrage, splash natif non étiré, absence de clavier automatique, configuration serveur, persistance et connexion au serveur de production ; le parcours de jeu complet (géoloc native, salon, ping, taunt, chat, duo, reprise à froid, tuiles Esri, avatar blob) avait été validé sur émulateur Android 15 via WebView DevTools. Les capteurs physiques restants (GPS/caméra en jeu réel) restent à confirmer lors d'une partie grandeur nature. L'ancien « artefact de composition » observé sur émulateur (`adb screencap` montrant l'écran de démarrage) était en réalité le bug du splash Capacitor figé, corrigé en v1.0.1 (splash entièrement géré par `MainActivity` via l'API Android 12+).
- **Cloudflare** : la zone `hdbento.com` est en mode SSL **Flexible** (choix existant de la zone). Pour éviter une boucle de redirection avec NPM (qui force HTTPS), l'enregistrement `manhunt.hdbento.com` est en **DNS only** : Cloudflare gère le DNS, NPM sert le TLS wildcard. Passer la zone en **Full (strict)** permettrait d'activer le proxy Cloudflare (orange) sans boucle.
- **Altitude / hauteur** : dépend de l'altitude GPS fournie par le téléphone (souvent absente en intérieur) ; la règle de hauteur max est donc indicative et configurable.
- **Flux vidéo GM** : clips autonomes d'environ 2,2 s (quasi-live), pas un flux WebRTC continu ; le son est coupé par défaut côté GM (bouton pour l'activer) pour respecter les politiques d'autoplay.
- **Vocal** : mesh pair-à-pair adapté aux petits groupes (≤ 6–8 personnes) ; un serveur TURN est nécessaire pour les réseaux mobiles stricts.
- **Tuiles de carte** : Esri World Dark Gray Canvas (gratuit sans clé, attribution obligatoire) avec zoom natif 16 puis sur-zoom ; pour un usage à très grande échelle, utilise ton propre serveur de tuiles.
- **Hors-ligne** : l'application et le dernier état de partie restent consultables, mais une partie multijoueur nécessite le serveur pour synchroniser les joueurs.

---

Développé avec soin — bon courage pour la traque. 🎯
