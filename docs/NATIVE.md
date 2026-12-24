# Packaging natif Manhunt — Android & iOS

Documentation de référence pour les builds natifs de **Manhunt** (Capacitor 9, React + Vite).
Dernière mise à jour : 24 décembre 2026.

| Élément | Valeur |
| --- | --- |
| App ID | `app.manhunt.game` |
| Nom affiché | Manhunt |
| Version | `1.0.1` (versionCode `2`, build iOS `2`) |
| Capacitor | `9.2.1` (CLI, core, android, ios) |
| WebView / contenu embarqué | `dist/` copié dans l'app, servi en `https://localhost` (Android) / `capacitor://localhost` (iOS) |
| APK release | `release/Manhunt-Android-v1.0.1.apk` (signé, **frontend réel embarqué**, 6 665 148 octets, SHA-256 `2d0f6508c7848c74c75e36be9d4778b58d5c4c8d9c6ac32e93ec41e072c20185`, testé sur téléphone réel Xiaomi 14 Ultra Android 17 + émulateur Android 15) |
| IPA non signé | `release/Manhunt-iOS-unsigned.ipa` (3 340 452 octets, SHA-256 `b1b783d03368ce06cba89681ca35767be900884bc73131a490be187c04510147`) — construit avec succès par GitHub Actions macOS (run #51662719662, 3 min 17 s) |
| Déploiement en ligne | `https://manhunt.hdbento.com` — LXC 122 `192.168.1.69:3000` derrière Nginx Proxy Manager (VPS OVH) + DNS Cloudflare — voir `docs/DEPLOYMENT.md` |
| Projet iOS | `ios/App/App.xcodeproj` (SPM, sans Podfile) + workflow `.github/workflows/ios-unsigned-ipa.yml` |

> ✅ **APK final v1.0.1** : `release/Manhunt-Android-v1.0.1.apk` embarque le frontend web réel
> (React/Vite compilé, `assets/public/assets/index-DdpzgFII.js`, ~6,4 Mo : tuiles Esri, avatars/Gravatar, formulaires compatibles gestionnaires de mots de passe). Il a été reconstruit avec
> `bash scripts/build-android.sh`, vérifié par `apksigner` / `aapt2`, puis **testé sur un téléphone
> physique Xiaomi 14 Ultra (Android 17 / HyperOS, 1440×3200)** via adb : splash natif centré non
> étiré, démarrage sans clavier, première configuration serveur + persistance, connexion au serveur
> de production et zones sûres — ainsi que sur **émulateur Android 15 (Pixel 7) via WebView
> DevTools** (configuration serveur, inscription, géolocalisation native Capacitor, salon, ping,
> taunt, chat, duo GPS, reprise de partie après redémarrage à froid).
> Voir `docs/TEST-REPORT.md` § Android natif. Pour toute modification du frontend, relance
> `bash scripts/build-android.sh` (voir §3.5).

---

## 1. Architecture native

- L'application web est **embarquée** dans le binaire (`webDir: "dist"`). Au lancement, la WebView
  charge le build local (`https://localhost` sur Android, `capacitor://localhost` sur iOS) :
  contexte sécurisé, donc `getUserMedia`, géolocalisation, service worker et stockage local
  fonctionnent sans dépendre du réseau.
- Le **serveur de jeu** (Express + Socket.IO) est configuré par l'utilisateur au premier lancement
  dans le champ « Serveur » de l'application (ex. `https://mon-serveur.fr` ou
  `http://192.168.1.20:3000`). L'app se connecte ensuite à cette URL en HTTP/HTTPS et WS/WSS.
- Pour permettre un serveur **LAN en HTTP** depuis la page `https://localhost`, la configuration
  active :
  - Android : `server.cleartext: true` (génère `res/xml/network_security_config.xml` avec
    `cleartextTrafficPermitted="true"`), `android.allowMixedContent: true` (contenu mixte autorisé
    dans la WebView), et `android:usesCleartextTraffic="true"` dans le manifest.
  - iOS : `NSAppTransportSecurity` avec `NSAllowsArbitraryLoads`,
    `NSAllowsArbitraryLoadsInWebContent` et `NSAllowsLocalNetworking` à `true`.
- En production, servez le serveur en **HTTPS/WSS** (voir §5).

`capacitor.config.ts` définit aussi le fond `#090b0f`, le splash de lancement **géré nativement**
(`launchShowDuration: 0` neutralise le plugin `@capacitor/splash-screen` : sur Android le splash
est piloté par `MainActivity` via l'API SplashScreen Android 12+ / `core-splashscreen`, sur iOS par
`LaunchScreen.storyboard`) et la barre d'état sombre (`StatusBar.style: "DARK"`).

> **Note d'intégration backend** : côté navigateur, l'origine de l'app native est
> `https://localhost` (Android) et `capacitor://localhost` (iOS). Si le serveur applique une
> liste blanche CORS pour Socket.IO / API, elle doit accepter ces origines en plus de l'origine web.

---

## 2. Icônes et identité visuelle

Le mark Manhunt est défini **vectoriellement** dans `scripts/generate-icons.mjs` (aucune police
externe, aucun filtre SVG) : œil cyan `#35e0ff` + iris/orbite orange `#ff5a1f` au centre d'un
réticule segmenté, balayage radar et échos, sur fond quasi-noir `#090b0f`; wordmark géométrique
`MANHUNT` (MAN blanc, HUNT orange) sur l'écran de démarrage.

Régénérer toutes les images (web + natives) :

```bash
npm run icons          # = node scripts/generate-icons.mjs
```

Le script réécrit les assets Android (`android/app/src/main/res/...`) et iOS
(`ios/App/App/Assets.xcassets/...`) **si les dossiers existent**, puis il faut reconstruire
(`npx cap sync android` n'est pas nécessaire pour les ressources natives, `./gradlew assembleRelease` suffit).

| Fichier | Taille / rôle |
| --- | --- |
| `resources/icon.svg` | Source vectorielle du mark (1024, coins HUD) |
| `resources/icon.png` | 1024×1024, RGB sans alpha — icône de référence / stores |
| `resources/icon-foreground.png` | 1024×1024, alpha, mark à 70 % — avant-plan adaptatif Android |
| `resources/icon-maskable.svg`, `icon-foreground.svg`, `splash.svg` | Sources SVG intermédiaires |
| `resources/splash.png`, `resources/splash-dark.png` | 2732×2732, fond sombre, logo + wordmark centrés |
| `public/icons/icon-192.png`, `icon-512.png` | Icônes PWA « any » (fond plein + coins HUD) |
| `public/icons/maskable-512.png` | Maskable : fond plein bord à bord, mark dans la zone sûre 80 % |
| `public/icons/apple-touch-icon.png` | 180×180, opaque |
| `public/icons/icon-1024.png` | 1024×1024, bonus (stores / raccourcis) |
| `public/favicon.svg` | Favicon vectoriel simplifié 64×64 |
| Android mipmaps | `ic_launcher.png` (48/72/96/144/192), `ic_launcher_round.png`, `ic_launcher_foreground.png` (108/162/216/324/432), adaptatif `mipmap-anydpi-v26` (fond `#090b0f`, monochrome inclus) |
| Android splash | `drawable/splash.png`, `drawable-port-*`, `drawable-land-*` |
| iOS | `AppIcon.appiconset/AppIcon-512@2x.png` (1024, sans alpha) et `Splash.imageset/splash-2732x2732*.png` |

`public/manifest.webmanifest` et `public/sw.js` ne sont **pas** gérés ici (responsabilité frontend).

---

## 3. Android

### 3.1 Ce qui est configuré

- `android/app/src/main/AndroidManifest.xml` :
  - permissions : `INTERNET`, `ACCESS_NETWORK_STATE`, `WAKE_LOCK`, `ACCESS_FINE_LOCATION`,
    `ACCESS_COARSE_LOCATION`, `CAMERA`, `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, `VIBRATE`,
    `POST_NOTIFICATIONS` ;
  - `uses-feature` caméra/micro/localisation en `required="false"` (aucun appareil exclu) ;
  - `android:usesCleartextTraffic="true"`, `android:networkSecurityConfig="@xml/network_security_config"`,
    `android:allowBackup="false"`, `hardwareAccelerated="true"` ;
  - libellé `Manhunt`, activité `app.manhunt.game.MainActivity` (`windowSoftInputMode="adjustResize"`).
  - Le manifest fusionné ajoute deux permissions techniques issues des bibliothèques :
    `android.permission.USE_LOCATION_BUTTON` et
    `app.manhunt.game.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION` (sans effet visible pour l'utilisateur).
- `res/values/styles.xml` : thèmes sombres (`Theme.AppCompat.NoActionBar`, fond `#090b0f`, barres
  système sombres, `windowLightStatusBar=false`) ; thème de lancement `Theme.SplashScreen` avec
  `windowSplashScreenBackground=#090b0f`, `windowSplashScreenAnimatedIcon=@mipmap/ic_launcher_foreground`
  et `postSplashScreenTheme`. **Pas de `android:background=@drawable/splash`** : ce bitmap carré étiré
  plein écran était la cause du splash déformé sur les écrans 20:9 (v1.0.0 → corrigé v1.0.1).
- `app/src/main/java/app/manhunt/game/MainActivity.java` :
  - `SplashScreen.installSplashScreen(this)` **avant `super.onCreate()`** (obligatoire pour l'API
    Android 12+ et la compatibilité `< 12` via `androidx.core:core-splashscreen`) ;
  - `setKeepOnScreenCondition` : le splash reste affiché jusqu'au premier rendu de la WebView
    (`WebViewListener.onPageCommitVisible`) **et** au moins 500 ms (masque le chargement des polices),
    avec un filet de sécurité à 1 800 ms ;
  - le plugin `@capacitor/splash-screen` est neutralisé (`launchShowDuration: 0`) et le
    `SplashScreen.hide()` JS supprimé : sur Android 12+, son `installSplashScreen()` appelé après
    `super.onCreate()` et le retrait hors thread UI de son `OnPreDrawListener` pouvaient **figer
    définitivement le rendu de la WebView** (splash bloqué au démarrage, clavier visible par-dessus) ;
  - permissions durcies caméra/micro/localisation (voir §3.2).
- `res/values/colors.xml`, `res/values/ic_launcher_background.xml` : palette Manhunt.
- `android/app/build.gradle` : `applicationId "app.manhunt.game"`, `versionName "1.0.1"` (`versionCode 2`),
  `signingConfigs.release` alimenté par `android/keystore.properties`, `buildTypes.release`
  signé, R8 activé (`minifyEnabled true`), ressources non réduites (`shrinkResources false`).
- `android/variables.gradle` (généré par Capacitor 9.2.1) : `minSdkVersion 26`, `compileSdkVersion 37`,
  `targetSdkVersion 37`, AGP `9.4.1`, Gradle `9.8.2`.

### 3.2 Autorisations à l'exécution : WebView, caméra, micro, localisation

Inspection du code Capacitor 9.2.1 (`node_modules/@capacitor/android/capacitor/...`) :

- `BridgeWebChromeClient.onPermissionRequest()` : pour `VIDEO_CAPTURE` demande `CAMERA`, pour
  `AUDIO_CAPTURE` demande `MODIFY_AUDIO_SETTINGS` + `RECORD_AUDIO` ; n'accorde que si
  `bridge.isTrustedOrigin(origin)` (origine de l'app ou origine `https` listée dans
  `allowNavigation`). `BridgeWebChromeClient.onGeolocationPermissionsShowPrompt()` demande
  `ACCESS_COARSE_LOCATION` + `ACCESS_FINE_LOCATION` et accepte la localisation approximative seule
  sur Android 12+.
- `Bridge.initWebView()` active `setJavaScriptEnabled`, `setDomStorageEnabled`,
  `setGeolocationEnabled(true)`, `setMediaPlaybackRequiresUserGesture(false)` et
  `MIXED_CONTENT_ALWAYS_ALLOW` (via `android.allowMixedContent`).
- Les plugins `@capacitor/geolocation` (`requestPermissions`) et `@capacitor/camera`
  (`requestPermissions`) s'appuient sur les permissions **déclarées dans le manifest** (toutes
  présentes) et sur le mécanisme d'alias de permissions de Capacitor.

**Code natif ajouté** — `android/app/src/main/java/app/manhunt/game/MainActivity.java` :
`BridgeWebChromeClient` fonctionne pour le contenu embarqué (`https://localhost` est une origine de
confiance), mais refuserait `getUserMedia`/la géolocalisation si la WebView naviguait vers un serveur
distant en HTTP. `MainActivity` installe donc `ManhuntChromeClient extends BridgeWebChromeClient` qui :

1. demande explicitement `CAMERA` / `RECORD_AUDIO` (VIDEO/AUDIO_CAPTURE) ou
   `ACCESS_FINE_LOCATION` + `ACCESS_COARSE_LOCATION` avant d'accorder ;
2. n'autorise que les origines de confiance : `localhost`/`127.0.0.1` ou l'hôte de la page
   actuellement chargée dans la WebView (les iframes tierces sont refusées) ;
3. accepte la localisation approximative seule ;
4. refuse proprement une demande précédente encore en attente.

Déroulé typique au premier lancement : le frontend appelle `Geolocation.requestPermissions()` →
boîte de dialogue système « Position » ; `Camera.requestPermissions()` → « Caméra » ; puis
`getUserMedia({video, audio})` → « Micro » (la caméra déjà accordée n'est pas redemandée). En cas de
refus définitif (« Ne plus demander »), l'utilisateur doit réactiver les permissions dans
**Paramètres → Applications → Manhunt → Autorisations**. `POST_NOTIFICATIONS` est déclarée mais
n'est pas demandée au démarrage (aucun plugin de notifications locales installé).

### 3.3 Installer l'APK sur Android

1. Récupérer `release/Manhunt-Android-v1.0.1.apk` (Android 8.0 / API 26 minimum).
2. Le copier sur le téléphone (câble USB, Drive, courriel…) ou le servir localement.
3. Ouvrir le fichier ; Android demande d'autoriser les **sources inconnues** pour l'application
   utilisée (Fichiers, Chrome…) : *Paramètres → Applications → Accès spéciaux → Installer des
   applications inconnues* → autoriser l'app concernée.
4. Play Protect peut afficher « Application inconnue » : *Installer quand même* (l'APK est signé
   avec une clé auto-signée de développement, pas par le Play Store).
5. Lancer **Manhunt**, accepter les permissions demandées (position, caméra, micro).

Mise à jour : installer un APK signé avec **la même clé** par-dessus l'ancien (les données de l'app
sont conservées). Une clé différente impose de désinstaller d'abord.

### 3.4 Premier lancement : configurer le serveur

1. Démarrer le serveur Manhunt sur la machine d'hébergement (port `3000` par défaut, écoute
   `0.0.0.0` pour être joignable sur le LAN).
2. Au premier lancement de l'app, renseigner le champ **« Serveur »** :
   - production / Internet : `https://mon-serveur.fr` (recommandé, WSS automatique) ;
   - réseau local : `http://192.168.1.20:3000` (le téléphone doit être sur le même Wi-Fi ;
     remplacer l'IP par celle de la machine qui héberge le serveur).
3. Valider : l'app enregistre l'URL et s'y connecte (API + Socket.IO).

Si la connexion échoue en LAN : vérifier l'IP (`ip addr` / `ipconfig`), le pare-feu de la machine
(autoriser TCP 3000), l'isolation des clients Wi-Fi (certains routeurs/guest Wi-Fi bloquent les
communications entre appareils) et que le serveur écoute bien sur `0.0.0.0`.

### 3.5 Reconstruire l'APK avec le vrai frontend

Environnement de cette machine (déjà installé) :

- JDK 21 : `/usr/lib/jvm/java-21-openjdk-amd64` (`openjdk 21.0.13.1`)
- SDK Android : `/opt/android-sdk` (`platform-tools`, `platforms;android-37.0`,
  `build-tools;37.0.0`; `platforms;android-36` et `build-tools;36.0.0` également installés)
- `android/local.properties` : `sdk.dir=/opt/android-sdk`
- `android/local.env` (non versionné) :
  ```bash
  export ANDROID_HOME=/opt/android-sdk
  export ANDROID_SDK_ROOT=/opt/android-sdk
  export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
  export PATH="$JAVA_HOME/bin:$ANDROID_HOME/platform-tools:$ANDROID_HOME/cmdline-tools/latest/bin:$PATH"
  ```

**Commande unique (recommandée)** :

```bash
cd /opt/stacks/manhunt
source android/local.env        # ou exporter ANDROID_HOME / JAVA_HOME (le script les détecte aussi)
bash scripts/build-android.sh   # npm run build -> npx cap sync android -> ./gradlew assembleRelease -> release/Manhunt-Android-v1.0.1.apk + apksigner verify
```

Options : `--skip-web` (réutilise `dist/` tel quel), `--skip-sync` (ne relance pas `cap sync`).
Le script **échoue** si `npm run build` échoue (pas de packaging silencieux d'un vieux `dist/`) et
affiche un avertissement si `dist/index.html` est encore le placeholder.

**Équivalent manuel** :

```bash
source android/local.env
npm run build
npx cap sync android
(cd android && ./gradlew assembleRelease)
cp android/app/build/outputs/apk/release/app-release.apk release/Manhunt-Android-v1.0.1.apk
/opt/android-sdk/build-tools/37.0.0/apksigner verify --verbose --print-certs release/Manhunt-Android-v1.0.1.apk
```

`npm run build` exécute `tsc -p tsconfig.json --noEmit && vite build` et produit `dist/` (Vite y
copie automatiquement `public/` : favicon, icônes PWA, manifest et service worker).
`npx cap sync android` copie `dist/` dans `android/app/src/main/assets/public/`, met à jour
`capacitor.config.json`, `capacitor.build.gradle` et `capacitor.settings.gradle` (6 plugins).
La version du fichier de sortie suit `package.json` (`version`) ou la variable `MANHUNT_VERSION`.

### 3.6 Signature release et keystore

- Keystore de démonstration : `android/manhunt-release.keystore` (PKCS12, RSA 2048, alias
  `manhunt`, validité 10 000 jours, mot de passe `manhunt2026`).
- Identifiants : `android/keystore.properties` (`storeFile`, `storePassword`, `keyAlias`,
  `keyPassword`). Modèle : `android/keystore.properties.example`.
- `android/.gitignore` ignore `*.keystore`, `*.jks`, `keystore.properties`, `local.properties`,
  `local.env` : **ces fichiers ne doivent jamais être poussés** sur un dépôt public.
- Empreinte du certificat de ce keystore de démonstration :
  `SHA-256 = 36:18:28:DF:0B:68:84:06:60:7E:12:46:2F:65:CF:6B:99:A1:C9:2B:13:6A:D7:76:7A:35:ED:27:67:17:80:E3`.

Pour une diffusion publique, **générez votre propre keystore** et changez le mot de passe :

```bash
keytool -genkeypair -v -keystore android/manhunt-release.keystore -alias manhunt \
  -keyalg RSA -keysize 2048 -validity 10000 -storetype PKCS12 \
  -storepass "MOT_DE_PASSE_FORT" -keypass "MOT_DE_PASSE_FORT" \
  -dname "CN=Manhunt, OU=Manhunt Game, O=Manhunt, L=Paris, C=FR"
# puis reporter les valeurs dans android/keystore.properties
```

Conservez le keystore et ses mots de passe en lieu sûr : sans eux, impossible de publier une mise à
jour qui s'installe par-dessus l'application existante.

### 3.7 Dépannage Android

| Symptôme | Cause / solution |
| --- | --- |
| `SDK location not found` | `ANDROID_HOME` non défini et `android/local.properties` absent → `source android/local.env`. |
| `Java 21+ requis` / erreur Kotlin/AGP | Le wrapper Gradle 9.8.2 et AGP 9.4.1 exigent JDK 21 ; `export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64`. |
| Échec de téléchargement Gradle/dépendances | Le premier build télécharge `gradle-9.8.2-all.zip` (~265 Mo) et les dépendances Maven (google(), mavenCentral()) : vérifier le proxy/la connexion, puis relancer `./gradlew assembleRelease`. |
| `keystore.properties est introuvable` | Copier `android/keystore.properties.example` → `android/keystore.properties` et renseigner le keystore. |
| `Platform 37 introuvable` | `sdkmanager "platforms;android-37.0" "build-tools;37.0.0"` (le script tente l'installation automatique si `sdkmanager` est présent). |
| App sans réseau vers le serveur LAN | Pare-feu/port 3000, IP du serveur, Wi-Fi isolation ; le trafic HTTP clair est déjà autorisé côté app. |
| Splash étiré ou écran figé au démarrage (v1.0.0) | Corrigé en v1.0.1 : suppression de `android:background=@drawable/splash` du thème de lancement et neutralisation du plugin `@capacitor/splash-screen` (`launchShowDuration: 0`) au profit de l'API SplashScreen dans `MainActivity`. |
| Clavier ouvert automatiquement au lancement (v1.0.0) | Corrigé en v1.0.1 : `autoFocus` retiré du champ « Adresse du serveur » de `ServerSetupScreen` ; le clavier ne s'ouvre plus qu'au tap sur un champ. |
| Capture d'écran noire sur Xiaomi/HyperOS quand un mot de passe est saisi | Comportement du clavier sécurisé MIUI (`com.miui.securityinputmethod`) qui bloque les captures tant qu'un champ mot de passe est focalisé ; ce n'est pas un bug de l'app (l'affichage reste normal à l'écran, vérifié via `uiautomator`). |
| Écran de connexion sous la barre d'état sur Android 15+ / PWA iPhone | Corrigé en v1.0.1 : padding `var(--safe-top/bottom)` sur les écrans auth/setup et support des variables `--safe-area-inset-*` de Capacitor SystemBars. |
| Caméra/micro bloqués | Réinitialiser les autorisations dans Paramètres Android → Manhunt → Autorisations (un refus « Ne plus demander » ne réaffiche pas la boîte de dialogue). |

---

## 4. iOS

### 4.1 État du projet iOS sur cette machine Linux

- `npx cap add ios` **a fonctionné directement sur Linux** (aucune copie manuelle du template
  nécessaire) : Capacitor 9 a généré `ios/App/App.xcodeproj`, les sources SwiftUI/Swift
  (`App.swift`, `AppDelegate.swift`, `SceneDelegate.swift`, `CapacitorView.swift`), `Base.lproj/LaunchScreen.storyboard`,
  `Assets.xcassets`, `CapApp-SPM/` et `Info.plist`.
- **Capacitor 9 utilise Swift Package Manager par défaut** : le projet n'a **pas de `Podfile` ni
  de `App.xcworkspace`**. Les plugins (`@capacitor/app`, `camera`, `geolocation`, `haptics`,
  `splash-screen`, `status-bar`, `ios`) sont référencés par `ios/App/CapApp-SPM/Package.swift`
  (packages locaux pointant vers `node_modules/@capacitor/*` via `symlinks/capacitor-ios`).
  On compile donc avec `-project ios/App/App.xcodeproj -scheme App` (c'est ce que fait aussi
  `npx cap build ios` en mode SPM). Le workflow et le script gèrent quand même le cas CocoaPods
  (si un `ios/App/Podfile` apparaît, `pod install` est lancé et `-workspace App.xcworkspace` est utilisé).
- `npx cap sync ios` **fonctionne sur Linux** et a été exécuté : `dist/` a été copié dans
  `ios/App/App/public/` (dossier référencé dans Copy Bundle Resources de Xcode), `capacitor.config.json`
  et `Package.swift` régénérés. Sur macOS, il suffit de relancer `npx cap sync ios` après `npm run build`.
- `ios/App/App/Info.plist` configuré :
  - `CFBundleDisplayName = Manhunt`, `CFBundleDevelopmentRegion = fr`, `UIUserInterfaceStyle = Dark`,
    `UIViewControllerBasedStatusBarAppearance = true` (requis par `@capacitor/status-bar`) ;
  - descriptions d'usage en français : `NSLocationWhenInUseUsageDescription`,
    `NSLocationAlwaysAndWhenInUseUsageDescription` (optionnel, arrière-plan), `NSCameraUsageDescription`,
    `NSMicrophoneUsageDescription`, `NSPhotoLibraryUsageDescription`, `NSPhotoLibraryAddUsageDescription`,
    `NSLocalNetworkUsageDescription` ;
  - `NSAppTransportSecurity` : `NSAllowsArbitraryLoads`, `NSAllowsArbitraryLoadsInWebContent`,
    `NSAllowsLocalNetworking` à `true` (serveur auto-hébergé HTTP/WS sur LAN accepté) ;
  - orientations : portrait + paysages (iPhone), quatre orientations (iPad) ;
  - `ITSAppUsesNonExemptEncryption = false` ;
  - déploiement iOS 16.0 minimum, bundle id `app.manhunt.game` (`project.pbxproj`).
- `LaunchScreen.storyboard` : fond `#090b0f`, mode sombre, images `Splash.imageset` régénérées
  (2732×2732 en 1x/2x/3x) ; `AppIcon.appiconset/AppIcon-512@2x.png` = icône 1024×1024 RGB sans alpha.

**Ce qui a été vérifié statiquement sur Linux** (outils : `plistlib`, `xml.etree`, `sharp`, script Node) :

- `Info.plist` : XML/plist valide, 27 clés, toutes les descriptions d'usage et clés ATS présentes ;
- `LaunchScreen.storyboard` : XML valide, fond sombre ;
- `Contents.json` (AppIcon, Splash, racine) : JSON valide ; l'icône 1024×1024 est RGB sans canal alpha ;
  les 3 PNG de splash sont présents (2732×2732, opaques) ;
- `project.pbxproj` : `PRODUCT_BUNDLE_IDENTIFIER = app.manhunt.game`, référence de dossier `public`
  dans Copy Bundle Resources, `XCLocalSwiftPackageReference "CapApp-SPM"`, accolades/parenthèses équilibrées ;
- `CapApp-SPM/Package.swift` : les 7 chemins de packages locaux existent et contiennent un `Package.swift` ;
- `ios/App/App/public/index.html`, `capacitor.config.json`, `config.xml` présents (issus de `cap sync ios`) ;
- `.github/workflows/ios-unsigned-ipa.yml` : YAML valide (9 étapes) ; `scripts/package-ios-unsigned.sh` :
  syntaxe bash valide (`bash -n`) et refus explicite sur Linux.

**Ce qui n'a PAS pu être exécuté sur cette machine (Linux, sans Xcode)** :

- `xcodebuild` : compilation Swift, résolution SPM par Xcode, liaison, génération de l'archive/app ;
- `codesign` / création réelle de l'IPA (partie packaging du script macOS) et test d'installation
  sur iPhone. Le premier lancement du workflow GitHub Actions (ou sur un Mac) reste donc à valider ;
  il peut nécessiter un ajustement mineur selon la version de Xcode du runner (le déploiement cible
  iOS 16.0 et le template Capacitor 9.2.1 est prévu pour Xcode récent).

### 4.2 Option A — PWA « Sur l'écran d'accueil » (recommandée pour la plupart des utilisateurs iPhone)

Aucun compte Apple, aucun IPA, aucune expiration. Nécessite que Manhunt soit servi en **HTTPS**
(ou en localhost) pour que le service worker, la géolocalisation et la caméra fonctionnent.

1. Ouvrir l'URL HTTPS de Manhunt dans **Safari** sur iPhone (iOS 16.4+ pour les notifications web).
2. Bouton **Partager** → **Sur l'écran d'accueil** → **Ajouter**.
3. Lancer Manhunt depuis l'icône (mode plein écran, icône `apple-touch-icon.png`, thème sombre).
4. Les permissions position/caméra/micro sont demandées par Safari comme sur le web ; le champ
   « Serveur » de l'app web n'est pas nécessaire puisque la PWA est servie par le serveur lui-même.

Limites : pas d'accès aux API natives Capacitor (haptics, statut de barre, etc. — le web doit prévoir
des fallbacks), comportement des permissions WebKit parfois plus strict (micro/caméra), pas de
publication App Store.

### 4.3 Option B — IPA non signé via GitHub Actions + AltStore / SideStore (Apple ID gratuit)

Un IPA **non signé** ne s'installe pas tel quel : il doit être re-signé avec **votre** Apple ID
(gratuit) par un outil de sideloading. Le workflow `.github/workflows/ios-unsigned-ipa.yml`
compile l'app sans signature sur un runner `macos-latest` et publie l'IPA en artefact.

**Déclencher le build** : pousser sur `main`/`master` (chemins frontend/iOS/config) ou manuellement :
GitHub → onglet **Actions** → **iOS unsigned IPA** → **Run workflow**. Durée indicative : 10–20 min.

Étapes du workflow : `actions/checkout` → Node 24 (`actions/setup-node`) → `npm ci` →
`npm run build` → `npx cap sync ios` → `cd ios/App && pod install` **si** `ios/App/Podfile` existe
(absent ici, projet SPM) → `bash scripts/package-ios-unsigned.sh --skip-sync --skip-pod-install`
(`xcodebuild ... CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" build`
puis `Payload/App.app` → `release/Manhunt-iOS-unsigned.ipa`) → `actions/upload-artifact` (artefact
`Manhunt-iOS-unsigned-ipa`, conservé 14 jours).

**Récupérer et installer** :

1. Télécharger l'artefact `Manhunt-iOS-unsigned-ipa.zip` depuis la page du workflow, le décompresser :
   on obtient `Manhunt-iOS-unsigned.ipa`.
2. Choisir un outil de sideloading avec un **Apple ID gratuit** :
   - **AltStore Classic** : installer AltServer sur un PC/Mac, brancher l'iPhone (ou même Wi-Fi),
     installer AltStore sur l'iPhone, puis ouvrir l'IPA avec AltStore. AltServer re-signe
     automatiquement avec l'Apple ID gratuit.
   - **SideStore** (sur l'appareil, sans PC après installation initiale) : nécessite un fichier
     d'appairage (pairing file) et l'activation du VPN local StosVPN ; SideStore re-signe l'IPA.
   - **Sideloadly** (PC/Mac) : alternative simple, re-signature avec Apple ID gratuit.
3. Sur iPhone : activer le **mode développeur** si demandé (*Réglages → Confidentialité et sécurité
   → Mode développeur*, redémarrage), puis approuver le certificat dans *Réglages → Général → VPN et
   gestion de l'appareil* → votre Apple ID → *Faire confiance*.
4. Lancer Manhunt, renseigner le champ « Serveur » (ex. `https://mon-serveur.fr` ou
   `http://192.168.1.20:3000`).

**Limites de l'Apple ID gratuit** : le certificat de développement expire au bout de **7 jours**
(l'app cesse de s'ouvrir) ; il faut re-signer/rafraîchir (AltStore/SideStore le font
automatiquement tant que le PC/SideStore est joignable) ; maximum 3 apps sideloadées et 10 App IDs
par semaine ; pas de publication App Store. Un compte Apple Developer payant (99 $/an) prolonge la
signature à 1 an et débloque TestFlight/App Store.

### 4.4 Option C — Compiler avec Xcode sur Mac

Prérequis : macOS avec Xcode récent (iOS 16+ SDK), CocoaPods inutile (projet SPM), Node 24.

```bash
npm ci
npm run build
npx cap sync ios
open ios/App/App.xcodeproj
```

Dans Xcode :

1. Sélectionner le projet **App** → target **App** → onglet **Signing & Capabilities** :
   cocher *Automatically manage signing*, choisir son **Team** (Apple ID gratuit ou compte payant).
   Avec un compte gratuit, `app.manhunt.game` doit être unique : si Xcode signale un conflit,
   changer le *Bundle Identifier* (ex. `app.manhunt.game.votre_nom`) — cela n'affecte pas le jeu.
2. Brancher l'iPhone (déverrouillé, mode développeur activé), choisir l'iPhone comme destination, **Run** (⌘R).
3. Au premier lancement : approuver le développeur dans *Réglages → Général → VPN et gestion de
   l'appareil*.

Ligne de commande équivalente (sans signature, pour vérifier la compilation) :

```bash
bash scripts/package-ios-unsigned.sh --skip-sync --skip-pod-install
# ou, à la main :
xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Release -sdk iphoneos \
  -derivedDataPath ios/App/build CODE_SIGNING_ALLOWED=NO CODE_SIGNING_REQUIRED=NO CODE_SIGN_IDENTITY="" build
```

(Le script `scripts/package-ios-unsigned.sh` est réutilisable en local sur Mac : sans option il
enchaîne `npm run build`, `npx cap sync ios`, `pod install` si Podfile, `xcodebuild` et le packaging
`release/Manhunt-iOS-unsigned.ipa`.)

---

## 5. Sécurité

- **Production : HTTPS/WSS obligatoires.** `usesCleartextTraffic`, `network_security_config`,
  `allowMixedContent` et les exceptions ATS (`NSAllowsArbitraryLoads`) sont activés pour permettre
  un serveur auto-hébergé en HTTP sur le réseau local ; tout le trafic peut alors circuler en clair
  sur le Wi-Fi. Derrière un reverse proxy TLS (Caddy, Nginx, Traefik…), saisir `https://…` dans le
  champ « Serveur » et, idéalement, retirer ces exceptions pour un build de production public.
- **Changez le keystore et le mot de passe de démonstration** (`manhunt2026`) avant toute diffusion :
  toute personne disposant de `android/manhunt-release.keystore` peut signer des mises à jour
  acceptées par les appareils où l'app est installée.
- Ne committez jamais `android/keystore.properties`, `android/*.keystore`, `android/local.env` ni
  `android/local.properties` (déjà ignorés par `android/.gitignore`). Sauvegardez le keystore hors ligne.
- L'APK release n'est pas débogable (`debuggable=false` par défaut, R8 actif) et `allowBackup=false`
  limite l'extraction des données de l'app (jetons de session) via sauvegarde ADB.
- La signature APK v2 est utilisée (suffisante pour minSdk 26 ; v1/v3 désactivées par défaut).
- `scripts/package-ios-unsigned.sh` produit un IPA **non signé** : ne le diffusez pas tel quel,
  chaque utilisateur doit le re-signer avec son propre Apple ID.

---

## 6. Fichiers créés / modifiés

**Brand & PWA**
- `resources/icon.svg`, `resources/icon.png`, `resources/icon-foreground.png`,
  `resources/icon-maskable.svg`, `resources/icon-foreground.svg`, `resources/splash.svg`,
  `resources/splash.png`, `resources/splash-dark.png`
- `public/favicon.svg`, `public/icons/icon-192.png`, `public/icons/icon-512.png`,
  `public/icons/maskable-512.png`, `public/icons/apple-touch-icon.png`, `public/icons/icon-1024.png`
- `scripts/generate-icons.mjs` (`npm run icons`)

**Capacitor**
- `capacitor.config.ts`
- `android/` — projet Capacitor 9 complet, avec en plus :
  - `AndroidManifest.xml`, `MainActivity.java`, `res/values/{colors,styles,ic_launcher_background}.xml`,
    `res/mipmap-*/ic_launcher*.png`, `res/drawable*/splash.png` (régénérés)
  - `app/build.gradle` (signature release, version 1.0.1), `gradle.properties` (`-Xmx3g`)
  - `manhunt-release.keystore`, `keystore.properties`, `keystore.properties.example`,
    `local.properties`, `local.env`, `.gitignore` (secrets ignorés)
- `ios/` — projet Capacitor 9 complet (SPM), avec en plus :
  - `App/App/Info.plist` (FR, permissions, ATS, sombre, orientations),
    `App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png`,
    `App/App/Assets.xcassets/Splash.imageset/splash-2732x2732*.png`,
    `App/App/Base.lproj/LaunchScreen.storyboard` (fond sombre)
  - `App/App/public/` et `App/App/capacitor.config.json` (générés par `npx cap sync ios`, ignorés par git)

**Build & CI**
- `scripts/build-android.sh`
- `scripts/package-ios-unsigned.sh`
- `.github/workflows/ios-unsigned-ipa.yml`
- `release/Manhunt-Android-v1.0.1.apk` (APK release signé, frontend réel embarqué) et `release/Manhunt-iOS-unsigned.ipa`
- `docs/NATIVE.md` (ce document), `docs/NATIVE-BUILD-LOG.md` (journal des commandes et résultats)

Le frontend (`src/`, `public/` hors icônes), le backend (`server/`) et la configuration de test
(`tests/e2e/`, `playwright.config.ts`) sont développés dans le même dépôt ; `npx cap sync` copie
`dist/` vers `android/` et `ios/`.

---

## 7. Vérifications effectuées et limites

- `apksigner verify --verbose --print-certs release/Manhunt-Android-v1.0.1.apk` : **Verifies**,
  schéma v2, 1 signataire, `CN=Manhunt, OU=Manhunt Game, O=Manhunt, L=Paris, ST=Ile-de-France, C=FR`,
  RSA 2048, SHA-256 `361828df…80e3`.
- `aapt2 dump badging` / `apkanalyzer manifest print` / `apkanalyzer manifest permissions` :
  package `app.manhunt.game`, versionName `1.0.1`, versionCode `2`, minSdk 26, targetSdk 37,
  libellé `Manhunt`, activité `app.manhunt.game.MainActivity`, permissions attendues,
  `usesCleartextTraffic=true`, `networkSecurityConfig`, `allowBackup=false`.
- `unzip -l` : `assets/public/index.html`, `assets/capacitor.plugins.json` (6 plugins),
  `assets/capacitor.config.json`, `classes.dex`, `lib/*` (4 ABI), ressources d'icônes/splash
  (noms raccourcis par AGP 9 : `res/…`, référencées via `aapt2 dump resources` :
  `mipmap/ic_launcher`, `ic_launcher_round`, `ic_launcher_foreground`, `drawable/splash`,
  `style/AppTheme.NoActionBarLaunch`).
- `zipalign -c -P 16 4` : OK (alignement 4 octets / pages 16 Ko) ; `unzip -t` : aucune erreur.
- `dex` (R8) : `app.manhunt.game.MainActivity` et les surcharges
  `onPermissionRequest` / `onGeolocationPermissionsShowPrompt` sont présentes dans le dex.
- **Téléphone réel Xiaomi 14 Ultra (Android 17 / HyperOS, 1440×3200, WebView 159)** : APK release v1.0.1 installé via adb, tests avant/après correctif (splash natif centré non étiré, clavier fermé au démarrage, première configuration serveur, persistance, connexion production, zones sûres) — voir `docs/TEST-REPORT.md` §4.2.
- **Émulateur Android 15 (Pixel 7, KVM)** : APK release installé et testé via WebView DevTools (voir `docs/TEST-REPORT.md` §4.2) — configuration serveur, inscription, géolocalisation native, salon, ping, taunt, chat, duo GPS, reprise après redémarrage à froid.
- **Compilation iOS réelle** : le workflow GitHub Actions `iOS unsigned IPA` a tourné avec succès sur `macos-latest` (run #51662719662, 3 min 17 s) et produit `Manhunt-iOS-unsigned.ipa` (binaire `App`, `Info.plist` version 1.0.1/build 2, `public/assets/index-DdpzgFII.js` identique au build web courant) — artefact téléchargé dans `release/Manhunt-iOS-unsigned.ipa`.
- **Reste à valider sur appareils physiques** : capteurs/GPS/caméra réels en partie (le démarrage, l'UI et la connexion serveur sont validés sur Android physique), signature de l'IPA avec un Apple ID gratuit via AltStore/SideStore (renouvellement 7 jours), test iPhone physique.
