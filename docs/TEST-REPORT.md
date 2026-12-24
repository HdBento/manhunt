# Rapport de tests & de validation — Manhunt 1.0.0

Date d'exécution : **24 décembre 2026**  
Environnement : Debian 13 (x86_64), Node.js 24.24.0, Chromium (Playwright 1.66.1), WebKit Playwright 27.2, JDK 21, Android SDK 37, émulateur Android 15 (API 35, Pixel 7, KVM).

## 1. Synthèse

| Suite | Périmètre | Résultat |
| --- | --- | --- |
| Tests serveur (`npm run test:server`) | **41 tests** d'intégration Node : API REST, Socket.IO, GameManager, médias chiffrés, persistance, **profils/Gravatar/avatars PNG-GIF-JPEG-WebP, socket frais** | ✅ **41 / 41** |
| Playwright Chromium (`playwright test --project=chromium`) | 3 scénarios fonctionnels (social, partie complète, PWA hors-ligne) + **14 tailles d'écran** | ✅ **17 / 17** |
| Playwright WebKit Safari (`playwright test --project=webkit-ios`) | 3 iPhone (SE, 14 Pro, 15 Pro Max) : auth, accueil, salon, partie active, fin, historique | ✅ **3 / 3** |
| **Smoke test production** `https://manhunt.hdbento.com` | Inscription, upload avatar, salon, 16 tuiles Esri, WSS, ping, taunt, danger/reprise | ✅ **0 erreur / 0 réponse ≥ 400** |
| Total Playwright | 20 tests | ✅ **20 / 20** en 4,0 min |
| Android natif (APK release) | Build, signature, contenu, installation, parcours complet + smoke final (avatar blob, tuiles Esri) sur émulateur Android 15 via WebView DevTools | ✅ validé |
| iOS | Workflow GitHub Actions macOS : **compilation réussie**, IPA non signé `release/Manhunt-iOS-unsigned.ipa` ; tests UI WebKit/Safari | ✅ compilé par la CI (signature Apple ID gratuit/AltStore restant à faire côté iPhone) |
| Build web / TypeScript | `tsc --noEmit` + `vite build` | ✅ 0 erreur |

---

## 2. Tests d'intégration serveur — 41 / 41

Commande : `npm run test:server` (`node --test server/tests/*.test.js`).

```
ℹ tests 41
ℹ suites 0
ℹ pass 41
ℹ fail 0
ℹ duration_ms 6270.672389
```

Fichiers :

- `server/tests/auth-social.test.js` — auth, profil, amis, groupes, chat de groupe, notifications socket.
- `server/tests/game-core.test.js` — création REST, salon, rôles, réglages, validation de démarrage, **tailoring de l'état** (un chasseur ne reçoit jamais les positions live des cacheurs, un cacheur jamais celles des chasseurs, GM voit tout et est toujours visible), pings visibles par rôle.
- `server/tests/pings-media.test.js` — ping manuel (note/photo, cooldown, rôles), précis/imprécis (rayon, jitter), ping auto planifié, ping forcé, **média chiffré au repos** (les octets sur disque ne contiennent pas le marqueur en clair), autorisations de téléchargement, pièce jointe au ping.
- `server/tests/mechanics.test.js` — boosts (spawn, collecte par rôle, radar, verrou, fantôme, leurre, auto-spawn), tags (proximité, acceptation, contestation, validation/refus GM, auto-confirmation, auto-rejet sans GM, fin automatique), camping, anti-boucle (rétrécissement du ping), hauteur, sortie de zone, devenir GM (1 seul, dernier cacheur, transfert des droits).
- `server/tests/duo.test.js` — **Duo GPS** : code, fusion pondérée à ≤ 40 m, précision améliorée, pings basés sur la position fusionnée, suspension au-delà de 40 m, séparation, codes expirés, unicité, reset.
- `server/tests/danger-history.test.js` — danger/blessure/pause GM, révélation des positions, **rendez-vous = centroïde borné**, gel/décalage des timers à la reprise, reprise réservée au manager, fin de partie (y compris en pause), reset/rematch, historique, **persistance à travers un redémarrage serveur**.
- `server/tests/comms-safety.test.js` — canaux de chat et confidentialité, taunts + rate-limit, vocal (join/leave/signal), **relais des flux vidéo uniquement vers les managers**, proximité/battement de cœur.
- `server/tests/profile-avatar.test.js` — **e-mail → hash Gravatar SHA-256** (e-mail privé, hash public), validation e-mail, mise à jour/effacement ; **upload PNG, GIF animé (octets conservés), JPEG, WebP**, refus SVG/HTML et fichiers > 5 Mo, remplacement (ancien fichier supprimé), suppression, propagation de l'avatar dans l'état de jeu en direct. 3 tests.

---

## 3. Tests end-to-end Playwright — 20 / 20

Commande : `npm run test:e2e` (le serveur de test est lancé sur le port 3100 avec une base neuve `/tmp/manhunt-e2e-data`, après `npm run build`).

Extrait de la sortie finale :

```
✓ 1  [chromium] 01-auth-social.spec.ts › auth UI, profil, mode nuit, amis, groupes et chat de groupe (7.5s)
✓ 2  [chromium] 02-game-flow.spec.ts › partie complète : salon, réglages, duo GPS, vocal, ping photo, chat, taunt, vidéo chiffrée, danger+caméra GM, boosts, tag contesté, fin, historique (48.9s)
✓ 3  [chromium] 03-pwa-offline.spec.ts › PWA hors-ligne : service worker, shell en cache, dernier état de partie, reconnexion et tuiles de carte en cache (7.5s)
✓ 4  [chromium] Desktop 1440×900 — auth, accueil, salon, partie active, fin de partie (9.9s)
✓ 5  [chromium] Laptop 1280×720 (9.4s)
✓ 6  [chromium] iPad 10.9" portrait — 820×1180 (11.0s)
✓ 7  [chromium] iPad 10.9" landscape — 1180×820 (9.9s)
✓ 8  [chromium] iPhone SE — 375×667 (9.8s)
✓ 9  [chromium] iPhone 13 mini — 375×812 (10.0s)
✓ 10 [chromium] iPhone 14 Pro — 393×852 (10.0s)
✓ 11 [chromium] iPhone 15 Pro Max — 430×932 (10.2s)
✓ 12 [chromium] Android compact — 360×740 (9.9s)
✓ 13 [chromium] Pixel 7 — 412×915 (9.6s)
✓ 14 [chromium] Galaxy Fold cover — 280×653 (9.6s)
✓ 15 [chromium] Petit téléphone — 320×568 (9.5s)
✓ 16 [chromium] iPhone 14 landscape — 844×390 (9.7s)
✓ 17 [chromium] Pixel 7 landscape — 915×412 (9.8s)
✓ 18 [webkit-ios] WebKit Safari iphone-se-375x667 (10.9s)
✓ 19 [webkit-ios] WebKit Safari iphone-14-pro-393x852 (10.5s)
✓ 20 [webkit-ios] WebKit Safari iphone-15-pro-max-430x932 (10.6s)

20 passed (3.9m)
```

### 3.1 Scénario 02 — partie complète (Chromium, 3 joueurs réels)

GM sur desktop 1440×900, cacheur sur iPhone 14 Pro (390×844), chasseur sur Pixel 7 (412×915), caméra/micro factices fournis par Chromium (`--use-fake-device-for-media-stream`), géolocalisation positionnée par contexte.

Étapes vérifiées :

1. Création du salon via l'UI, géolocalisation, code à 6 caractères, captures desktop/mobile.
2. Connexion des deux mobiles via le formulaire « Rejoindre avec un code » (rôle chasseur pour l'un).
3. Réglages GM aux sliders : cachette 0 s, fréquence 10 s, rayon de tag 30 m, périmètre 400 m.
4. Démarrage ; cartes Leaflet chargées avec **tuiles Esri World Dark Gray Canvas**, 3 marqueurs joueurs chez le GM, géoloc live envoyée.
5. **Duo GPS** : génération du code côté cacheur, acceptation côté chasseur → « Fusion active · ±6 m », « 2 📱 fusionnés ».
6. **Voice chat** : les deux mobiles rejoignent, chacun voit l'autre « connecté · audio en direct » (RTCPeerConnection établi), mute, sortie.
7. **Ping photo** : note + photo jointe → upload chiffré → ping visible chez le chasseur → clic sur le ping → photo déchiffrée affichée (`naturalWidth > 0`).
8. **Chat** : message global reçu, canal cacheurs invisible du chasseur et du GM, canal GM privé, captures.
9. **Taunt** 🔥 reçu et animé chez le chasseur.
10. **Vidéo chiffrée** : caméra + MediaRecorder 2,6 s → arrêt → upload → « Vidéo enregistrée et chiffrée · AES-256-GCM ».
11. **Danger** (SOS + raison « Tiers suspect ») : bannière de pause chez le cacheur (rendez-vous, coordonnées, itinéraire), 3 marqueurs visibles chez le cacheur pendant la pause (révélation), **flux d'urgence reçu par le GM** avec vidéo en lecture (`videoWidth > 0`), reprise GM, retour à 2 marqueurs, disparition des flux.
12. **Flux GM en direct** : toggle « Direct » côté cacheur → tuile « Direct GM » lue chez le GM → arrêt → flux disparu.
13. **Boost** : spawn GM → marqueur boost visible sur la carte du cacheur.
14. **Tag contesté** : tag → modale de contestation côté cacheur (raison « Il était derrière la grille ») → contestation listée chez le GM → refus GM → cacheur rétabli → second tag → acceptation → **fin automatique** « Les chasseurs gagnent ».
15. **Fin de partie** : bannière visible en haut du panneau (scroll réinitialisé), tracés et statistiques, photos de ping.
16. **Historique** : carte de la partie, replay Leaflet avec légende des 3 joueurs, photo chiffrée, aussi bien desktop que mobile.

Captures associées : `docs/screenshots/desktop-*.jpg`, `mobile-*.jpg`.

### 3.1 bis Scénario 01 — auth, profil, avatars, mots de passe, amis, groupes

- **Mots de passe** : formulaires `login` et `register` distincts (l'un retiré du DOM quand l'autre est affiché), `method=post`, `action=/api/auth/login|register`, `name=username|password|email`, `autocomplete=username|current-password|new-password|email` — vérifiés par assertions.
- **Inscription UI avec e-mail** : le hash Gravatar SHA-256 apparaît dans l'URL `https://www.gravatar.com/avatar/<hash>` ; route Playwright simulant un Gravatar existant → l'avatar affiché est bien `<img data-avatar-source="gravatar">`.
- **Upload GIF animé** : 1×1 GIF valide accepté, image affichée, source `uploaded`.
- **Upload PNG** (icône 192 px) : remplace le GIF, `naturalWidth === 192`, URL `/api/avatars/<id>?v=…` ; l'avatar importé est ensuite visible chez l'ami (Bob) dans sa liste d'amis ; l'ami sans e-mail/avatar conserve l'avatar de base.
- **Suppression** → retour Gravatar ; **Gravatar cassé** (réponse invalide) → fallback automatique sur l'avatar de base (emoji + couleur, aucune `<img>`).
- **Groupes** : création avec ami, chat bidirectionnel, sortie puis ré-entrée par code d'invitation.
- Mode nuit + capture `desktop-profile-night.jpg` (photo importée, badge « Photo importée », champ e-mail).

### 3.2 Scénario 03 — PWA hors-ligne

- Manifest `standalone`, 3 icônes + apple-touch-icon servis.
- Service worker actif et contrôlant la page ; caches `manhunt-v1.0.0-shell` (7 entrées) et `manhunt-v1.0.0-tiles` (tuiles Esri mises en cache après chargement de la carte).
- Passage hors-ligne (`context.setOffline(true)`) + rechargement : l'application se charge depuis le cache, la bannière « Hors-ligne — dernier état connu affiché » apparaît, le code du salon est restauré depuis le cache, la carte reste peinte avec les tuiles en cache, les actions sont désactivées.
- Retour en ligne : reconnexion socket, bannières retirées, message de chat envoyé et reçu.
- Capture : `docs/screenshots/mobile-offline.jpg`.

### 3.3 Matrice d'affichage — 14 viewports × 5 écrans

Chaque viewport exécute : page d'authentification → accueil connecté → salon (cacheur) → partie active (cacheur + GM) → fin de partie, avec vérification d'absence de débordement horizontal, de hauteur de jeu (`100dvh`), de tailles minimales carte/panneau, de présence des tuiles, de visibilité des résumés en haut du panneau et de zéro erreur console/page. Captures : `docs/screenshots/matrix-<viewport>-<écran>.jpg` (auth, home, lobby, active-hider, active-gm, ended).

| Appareil simulé | Dimensions | Moteur | Résultat | Spécificité testée |
| --- | --- | --- | --- | --- |
| Desktop | 1440×900 | Chromium | ✅ | 3 colonnes, sidebar |
| Laptop | 1280×720 | Chromium | ✅ | 3 colonnes, hauteur réduite |
| iPad 10.9" portrait | 820×1180 | Chromium | ✅ | layout mobile, 6 onglets GM |
| iPad 10.9" landscape | 1180×820 | Chromium | ✅ | layout desktop 3 colonnes |
| iPhone SE | 375×667 | Chromium | ✅ | petit écran, safe areas |
| iPhone 13 mini | 375×812 | Chromium | ✅ | encoche |
| iPhone 14 Pro | 393×852 | Chromium | ✅ | Dynamic Island |
| iPhone 15 Pro Max | 430×932 | Chromium | ✅ | grand écran |
| Android compact | 360×740 | Chromium | ✅ | 360 px, onglets scrollables |
| Pixel 7 | 412×915 | Chromium | ✅ | référence Android |
| Galaxy Fold (couverture) | 280×653 | Chromium | ✅ | 280 px, troncatures propres |
| Petit téléphone | 320×568 | Chromium | ✅ | 320×568, iPhone SE 1re gén. |
| iPhone 14 landscape | 844×390 | Chromium | ✅ | mode paysage hauteur 390 px |
| Pixel 7 landscape | 915×412 | Chromium | ✅ | paysage Android |

### 3.4 WebKit / Safari iPhone — 3 / 3

Projet Playwright `webkit-ios` (moteur WebKit, user-agent Safari iPhone 18, `isMobile`, `hasTouch`, `deviceScaleFactor: 2`), avec géolocalisation et joueurs supplémentaires pilotés par sockets :

| Appareil | Dimensions | Résultat | Parcours |
| --- | --- | --- | --- |
| iPhone SE | 375×667 | ✅ | auth → accueil → salon → partie active (GM) → fin → historique |
| iPhone 14 Pro | 393×852 | ✅ | idem |
| iPhone 15 Pro Max | 430×932 | ✅ | idem |

Les tuiles **Esri Dark Gray** sont nativement sombres (plus de filtre d'inversion CSS dépendant du moteur de rendu) ; un léger filtre de teinte est appliqué directement aux `<img class="leaflet-tile">`. Les cartes sont sombres et lisibles sur Chromium, WebKit et Android WebView. Captures : `docs/screenshots/webkit-iphone-*.jpg`.

---

## 4. Android natif — APK release testé sur émulateur

### 4.1 Build & vérifications statiques

- Commande : `bash scripts/build-android.sh` → `npm run build` → `npx cap sync android` → `./gradlew assembleRelease` → `apksigner verify`.
- Sortie : `BUILD SUCCESSFUL`, APK `release/Manhunt-Android-v1.0.0.apk`, **6 665 856 octets** (6,36 Mio / 6,4 Mo).
- SHA-256 : `99fe7d48bbe6148f918fc300a926d603d50c45752cf2fe3719cd701fd041b9e3`.
- Signature : `apksigner verify --verbose --print-certs` → **Verifies**, schéma v2, certificate DN `CN=Manhunt, OU=Manhunt Game, O=Manhunt, L=Paris, ST=Ile-de-France, C=FR`.
- Manifest (`aapt2 dump badging`) : `package: name='app.manhunt.game' versionCode='1' versionName='1.0.0'`, `minSdkVersion 26`, `targetSdkVersion 37`, permissions `INTERNET`, `ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `VIBRATE`, `POST_NOTIFICATIONS`.
- Contenu web : `assets/public/index.html`, `assets/public/assets/index-B502VB-h.js` (SHA-256 `67da9e20…d41b7` identique au `dist/` et au bundle servi par `manhunt.hdbento.com`), `manifest.webmanifest`, `sw.js`, icônes.
- iOS : `npx cap sync ios` OK ; workflow `.github/workflows/ios-unsigned-ipa.yml` exécuté avec succès sur GitHub Actions macOS et artifact IPA téléchargé (voir §4.3).

### 4.2 Test réel sur émulateur Android 15 (Pixel 7, API 35)

APK release installé avec `adb install -r` sur un AVD `manhunt` (Android 15, google_apis x86_64, KVM). Permissions runtime accordées (`pm grant`), position de l'émulateur réglée sur Paris (`adb emu geo fix 2.3522 48.8566`). La WebView de l'APK release est pilotée via **WebView DevTools** (`adb forward tcp:9222 localabstract:webview_devtools_remote_<pid>` + CDP). Deux campagnes ont été menées : le parcours complet initial, puis un **smoke final sur l'APK reconstruit** (nouveau frontend Esri/avatars/Gravatar).

Résultat de l'exécution (script de validation natif) :

```json
{
  "serverSetup": "ok",
  "register": "ok (droidkqkh)",
  "joinLobby": "LVTM2M",
  "phaseActive": "ok",
  "nativeGeolocation": { "lat": 48.8566, "lng": 2.3521983, "accuracy": 5, "altitude": 0 },
  "ping": { "kind": "imprecise", "radius": 80, "lat": 48.8565805, "lng": 2.3522384, "note": "Test ping Android natif" },
  "taunt": true,
  "chat": true,
  "duoCode": "9AC7",
  "coldRestart": {
    "oldPid": "3757",
    "newPid": "4099",
    "resumedGame": true,
    "bodyStart": "CHASSE | 00:23 | 🏁 | Hub | 🎭 | CACHEURS | Leurre | 💀 | Toi | ..."
  }
}
```

Ce qui est démontré :

1. **Écran de configuration du serveur** affiché au premier lancement ; saisie de `10.0.2.2:3000` → écran d'authentification.
2. **Inscription** depuis l'UI native (formulaire React dans la WebView).
3. **Salon** : partie créée côté serveur (GM + chasseur connectés par sockets), le téléphone Android rejoint avec le code comme cacheur.
4. **Géolocalisation native** : le plugin `@capacitor/geolocation` transmet la position de l'émulateur au serveur (`lat 48.8566, lng 2.3521983, précision 5 m`) ; marqueur « Toi » sur la carte, précision « ±5 m » dans le HUD.
5. **Ping manuel** saisi sur le téléphone → reçu par le GM côté serveur (`kind: imprecise`, rayon 80 m, note).
6. **Taunt**, **chat** et **génération de code Duo GPS** fonctionnels dans la WebView native.
7. **Redémarrage à froid** (`am force-stop` puis relance) : l'adresse du serveur, la session et la partie active sont restaurées ; l'application rouvre directement l'écran de jeu en phase CHASSE.

Captures WebView natives : `docs/screenshots/android-native-1-setup.jpg` … `android-native-7-cold-restart.jpg`.

**Smoke final sur l'APK reconstruit** (`99fe7d48…b9e3`, 6 665 856 octets, bundle `index-B502VB-h.js`) :

```json
{
  "serverSetup": "ok",
  "register": "ok",
  "avatarUpload": { "src": "blob:https://localhost/…", "naturalWidth": 192, "lobbyAvatarSource": "uploaded" },
  "lobbyCode": "A5BZ93",
  "map": { "loaded": 12, "esri": 12, "openstreetmap": 0, "sample": "https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/14/5636/8298" }
}
```

Ce smoke a aussi mis au jour puis validé deux correctifs réels propres au couple **WebView native + serveur LAN HTTP** :
1. **Mixed content `<img>`** : `http://10.0.2.2:3000/api/avatars/...` était bloqué comme image mixte depuis `https://localhost` alors que `fetch()` fonctionnait → `useAssetUrl` charge les médias du serveur HTTP en `blob:` sur natif (avatars, photos de ping, historique).
2. **Profil obsolète au `game:join`** : le socket ouvert avant l'upload d'avatar réinjectait l'ancien profil → `freshUser()` relit la ligne utilisateur en base à chaque `game:join` (test serveur dédié).
3. **Remount du lobby** : `PlayerRow` était défini à l'intérieur de `LobbyPanel` et se remontait à chaque tick, annulant le chargement des avatars ; extrait en composant de premier niveau.

Captures : `docs/screenshots/android-final-1-profile-avatar.jpg`, `android-final-2-lobby-esri-map.jpg`.

> **Note sur l'émulateur headless** : avec le rendu logiciel SwiftShader, `adb screencap` ne compose pas correctement la surface WebView (l'écran de démarrage natif reste visible dans la capture alors que la WebView rend le jeu, comme le montrent les captures `Page.captureScreenshot` prises via DevTools). Le rendu applicatif est correct ; un test sur un appareil Android physique reste recommandé pour valider le compositeur GPU réel, les capteurs et la caméra.

---

### 4.3 iOS — IPA non signé construit par GitHub Actions (macOS)

- Workflow : `.github/workflows/ios-unsigned-ipa.yml` exécuté sur `macos-latest` via GitHub Actions (dépôt public `HdBento/manhunt`).
- Dernier run : **#51649494132**, statut **success**, durée **2 min 18 s** (commit `5b689a1`).
- Étapes : Node 24 → `npm ci` → `npm run build` → `npx cap sync ios` → `scripts/package-ios-unsigned.sh` (`xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -sdk iphoneos CODE_SIGNING_ALLOWED=NO …` + packaging `Payload/App.app`) → upload artifact.
- Artefact téléchargé : `release/Manhunt-iOS-unsigned.ipa` — **3 341 181 octets**, SHA-256 `c942d80efc896877d64c725668f2dc08ed7288b79b847d38eab1f65655346948`.
- Contenu vérifié : `Payload/App.app/App` (binaire 2 228 064 octets), `Info.plist` (4 095 octets), `public/index.html`, `public/assets/index-B502VB-h.js` (SHA-256 `67da9e20…d41b7` **identique** au `dist/` local et au bundle servi sur `https://manhunt.hdbento.com`).
- Installation : AltStore / SideStore avec un Apple ID gratuit (re-signature tous les 7 jours) ou Xcode sur Mac ; procédure dans `docs/NATIVE.md`.

---

## 5. Ce qui n'a pas pu être exécuté

| Élément | Raison | Ce qui a été fait à la place |
| --- | --- | --- |
| Test sur iPhone physique / signature Apple ID | Pas d'iPhone ni de compte Apple ID dans cet environnement | **IPA non signé compilé avec succès par GitHub Actions macOS** (§4.3), installable via AltStore/SideStore ; parcours UI complet testé dans **WebKit/Safari** sur 3 tailles d'iPhone + PWA ; étapes de signature gratuite documentées dans `docs/NATIVE.md` |
| Test sur Android physique | Pas d'appareil | Émulateur Android 15 avec APK release + WebView DevTools (géoloc native, UI, sockets, redémarrage à froid) |
| Build de l'image Docker | Non exécuté ici | `Dockerfile` / `docker-compose.yml` fournis et relus ; le serveur tourne en production sur le LXC 122 (systemd) derrière NPM |
| Caméra/micro réels | Matériel absent | Périphériques factices Chromium (`--use-fake-device-for-media-stream`) : MediaRecorder, upload, flux GM, WebRTC vocal validés de bout en bout |

---

## 6. Captures & rapports

- **136 captures** dans `docs/screenshots/` : matrice complète (14 viewports × auth/home/lobby/active-hider/active-gm/ended), scénarios fonctionnels desktop/mobile, WebKit iPhone, Android natif.
- Rapport HTML Playwright : `playwright-report/index.html` (dernière exécution).
- Traces Playwright des échecs : `test-results/` (vide lors de la dernière exécution réussie).
