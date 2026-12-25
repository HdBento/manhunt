# Journal de build natif — Manhunt

> **Note** : ce journal documente le build initial **v1.0.0** puis le build **v2.0.0** (§8 ci-dessous). Pour les correctifs v1.0.1, voir `docs/NATIVE.md` et `docs/TEST-REPORT.md` §4.2. Les extraits des §§1–7 mentionnant `android:background=@drawable/splash` ou la version 1.0.0 sont historiques.

Machine : Linux Debian 13 (trixie), 12 cœurs, 24 Go RAM, Node v24.24.0, npm 11.21.3.
Date : 24 décembre 2026. Toutes les commandes ci-dessous ont été exécutées dans `/opt/stacks/manhunt`.

## 1. Outils installés

| Commande | Résultat |
| --- | --- |
| `apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openjdk-21-jdk-headless unzip curl` | OK — `openjdk version "21.0.13.1" 2026-11-17`, `OpenJDK Runtime Environment (build 21.0.13.1+2-Deb13u1)`, JVM 64 bits |
| `curl -fsSL -o cmdline-tools.zip https://dl.google.com/android/repository/commandlinetools-linux-13114758_latest.zip` | OK — 164 760 899 octets, extrait dans `/opt/android-sdk/cmdline-tools/latest` |
| `yes \| sdkmanager --licenses` | OK — `licenses exit=0` |
| `yes \| sdkmanager "platform-tools" "platforms;android-37.0" "build-tools;37.0.0" "platforms;android-36" "build-tools;36.0.0"` | OK — `platforms/`: `android-36`, `android-37.0` ; `build-tools/`: `36.0.0`, `37.0.0` ; platform-tools 37.0.3 |

Capacitor 9.2.1 (template `android-template.tar.gz`) exige `compileSdkVersion = 37`, `targetSdkVersion = 37`,
`minSdkVersion = 26`, AGP `9.4.1`, Gradle `9.8.2` → SDK 37 / build-tools 37.0.0 installés en plus de 36.

## 2. Icônes

| Commande | Résultat |
| --- | --- |
| `node scripts/generate-icons.mjs` (1er essai) | Échec `Expected boolean for autoOrient but received function` (réutilisation d'une instance `sharp` via `.clone()`) → corrigé en recréant `sharp(svg).resize(size)` par densité |
| `node scripts/generate-icons.mjs` | OK — `resources/icon.png` 1024×1024 RGB, `resources/icon-foreground.png` 1024×1024 RGBA, `resources/splash.png`/`splash-dark.png` 2732×2732 RGB, `public/icons/{icon-192,icon-512,maskable-512,apple-touch-icon,icon-1024}.png`, `public/favicon.svg` |
| `node scripts/generate-icons.mjs` (après `cap add android`/`ios`) | OK — mipmaps Android (`ic_launcher` 48→192, `ic_launcher_round`, `ic_launcher_foreground` 108→432, 11 drawables splash) et iOS (`AppIcon-512@2x.png` 1024×1024 RGB sans alpha, 3 splash 2732×2732) régénérés |

Contrôles `sharp.metadata()` : `resources/icon.png 1024x1024 ch=3 alpha=false`,
`public/icons/maskable-512.png 512x512 ch=3 alpha=false`, `public/icons/apple-touch-icon.png 180x180 ch=3 alpha=false`,
`ios/.../AppIcon-512@2x.png 1024x1024 ch=3 alpha=false`, `android/.../mipmap-xxxhdpi/ic_launcher.png 192x192 ch=3 alpha=false`.

## 3. Capacitor

| Commande | Résultat |
| --- | --- |
| création de `capacitor.config.ts` et `dist/index.html` placeholder (inexistant auparavant) | OK |
| `npx cap add android` | OK — 6 plugins détectés (app, camera, geolocation, haptics, splash-screen, status-bar), `android/` créé, `network_security_config.xml` généré (`cleartextTrafficPermitted="true"`) |
| `npx cap add ios` | OK sur Linux — projet SwiftUI + SPM généré (`ios/App/App.xcodeproj`, `CapApp-SPM`), **pas de Podfile** (Capacitor 9 utilise SPM par défaut) |
| `npx cap sync ios` | OK — `Copying web assets from dist to ios/App/App/public`, `Writing Package.swift`, 6 plugins |

Inspection du code natif Capacitor 9.2.1 :
- `BridgeWebChromeClient.onPermissionRequest` : `VIDEO_CAPTURE` → `CAMERA` ; `AUDIO_CAPTURE` → `MODIFY_AUDIO_SETTINGS` + `RECORD_AUDIO` ; accord conditionné à `bridge.isTrustedOrigin(request.getOrigin())`.
- `BridgeWebChromeClient.onGeolocationPermissionsShowPrompt` : demande `ACCESS_COARSE_LOCATION` + `ACCESS_FINE_LOCATION`, repli « approximative seule » sur Android 12+.
- `Bridge.initWebView` : `setGeolocationEnabled(true)`, `setDomStorageEnabled(true)`, `setMediaPlaybackRequiresUserGesture(false)`, `MIXED_CONTENT_ALWAYS_ALLOW` si `allowMixedContent`.
- `Bridge.isTrustedOrigin` : origine de l'app ou origine `https` listée dans `allowNavigation` → d'où l'ajout de `ManhuntChromeClient` dans `MainActivity.java` (origines `localhost` ou hôte de la page courante, demande explicite des permissions runtime).

## 4. Keystore

```
keytool -genkeypair -v -keystore android/manhunt-release.keystore -alias manhunt -keyalg RSA -keysize 2048 \
  -validity 10000 -storepass manhunt2026 -keypass manhunt2026 -storetype PKCS12 \
  -dname "CN=Manhunt, OU=Manhunt Game, O=Manhunt, L=Paris, ST=Ile-de-France, C=FR"
```

Résultat : `Génération d'une paire de clés RSA de 2 048 bits et d'un certificat auto-signé (SHA384withRSA)`,
`Valide du Thu Dec 24 16:22:12 CET 2026 au Mon May 11 17:22:12 CEST 2054`.
`keytool -list -v` : alias `manhunt`, `PrivateKeyEntry`, `CN=Manhunt, OU=Manhunt Game, O=Manhunt, L=Paris, ST=Ile-de-France, C=FR`,
`SHA 256: 36:18:28:DF:0B:68:84:06:60:7E:12:46:2F:65:CF:6B:99:A1:C9:2B:13:6A:D7:76:7A:35:ED:27:67:17:80:E3`, `RSA 2048`.

`android/keystore.properties` (ignoré par git) : `storeFile=manhunt-release.keystore`, `storePassword=manhunt2026`, `keyAlias=manhunt`, `keyPassword=manhunt2026`.
`android/local.properties` : `sdk.dir=/opt/android-sdk`. `android/local.env` : exports `ANDROID_HOME`, `ANDROID_SDK_ROOT`, `JAVA_HOME`, `PATH`.

## 5. Build APK

### Build n°1 — `bash scripts/build-android.sh --skip-web` (log `/tmp/opencode/android-build-1.log`)

- Téléchargement de Gradle 9.8.2 (`gradle-9.8.2-all.zip`, 264 652 692 octets) et des dépendances Maven.
- `npx cap sync android` : 6 plugins, OK.
- `./gradlew assembleRelease` : `BUILD SUCCESSFUL in 1m 30s`, `315 actionable tasks: 315 executed` (AGP 9.4.1, R8, lintVital, 4 ABI).
- APK : `release/Manhunt-Android-v1.0.0.apk`.

### Build n°2 (final, après correction icônes legacy opaques) — `bash scripts/build-android.sh --skip-web` (log `/tmp/opencode/android-build-2.log`)

```
> Task :app:mergeReleaseResources
> Task :app:processReleaseResources
> Task :app:packageRelease
> Task :app:assembleRelease
BUILD SUCCESSFUL in 3s
315 actionable tasks: 12 executed, 303 up-to-date
```

Artefact final :

```
-rw-r--r-- 1 root root 5484854 24 déc. 16:27 release/Manhunt-Android-v1.0.0.apk
550294ee82764bf14485a4eb70269237128bae6acf8d2bff4a2d8863f73b4f83  release/Manhunt-Android-v1.0.0.apk
```

⚠️ `dist/index.html` = placeholder (frontend non encore compilé) → APK de validation à reconstruire avec `bash scripts/build-android.sh`.

## 6. Vérifications de l'APK

`/opt/android-sdk/build-tools/37.0.0/apksigner verify --verbose --print-certs release/Manhunt-Android-v1.0.0.apk` :

```
Verifies
Verified using v1 scheme (JAR signing): false
Verified using v2 scheme (APK Signature Scheme v2): true
Verified using v3 scheme (APK Signature Scheme v3): false
Verified using v3.1 scheme (APK Signature Scheme v3.1): false
Verified using v3.2 scheme (APK Signature Scheme v3.2): false
Verified using v4 scheme (APK Signature Scheme v4): false
Verified for SourceStamp: false
Number of signers: 1
V2 Signer: certificate DN: CN=Manhunt, OU=Manhunt Game, O=Manhunt, L=Paris, ST=Ile-de-France, C=FR
V2 Signer: certificate SHA-256 digest: 361828df0b688406607e12462f65cf6b99a1c92b136ad7767a35ed27671780e3
V2 Signer: certificate SHA-1 digest: 5f22520bc74a0760c8e5d282d00b764cd1ba6295
V2 Signer: key algorithm: RSA
V2 Signer: key size (bits): 2048
```

`aapt2 dump badging release/Manhunt-Android-v1.0.0.apk` (extraits) :

```
package: name='app.manhunt.game' versionCode='1' versionName='1.0.0' platformBuildVersionName='17' platformBuildVersionCode='37' compileSdkVersion='37' compileSdkVersionCodename='17'
minSdkVersion:'26'
targetSdkVersion:'37'
uses-permission: name='android.permission.INTERNET'
uses-permission: name='android.permission.ACCESS_NETWORK_STATE'
uses-permission: name='android.permission.WAKE_LOCK'
uses-permission: name='android.permission.ACCESS_FINE_LOCATION'
uses-permission: name='android.permission.ACCESS_COARSE_LOCATION'
uses-permission: name='android.permission.CAMERA'
uses-permission: name='android.permission.RECORD_AUDIO'
uses-permission: name='android.permission.MODIFY_AUDIO_SETTINGS'
uses-permission: name='android.permission.VIBRATE'
uses-permission: name='android.permission.POST_NOTIFICATIONS'
uses-permission: name='android.permission.USE_LOCATION_BUTTON'
uses-permission: name='app.manhunt.game.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION'
application-label:'Manhunt'
launchable-activity: name='app.manhunt.game.MainActivity'  label='Manhunt' icon=''
native-code: 'arm64-v8a' 'armeabi-v7a' 'x86' 'x86_64'
```

`apkanalyzer manifest print` (extraits) :

```
package="app.manhunt.game"
android:versionCode="1" android:versionName="1.0.0"
android:allowBackup="false" android:hardwareAccelerated="true" android:usesCleartextTraffic="true"
android:networkSecurityConfig="@ref/0x7f130008"
android:name="app.manhunt.game.MainActivity" android:exported="true" android:windowSoftInputMode="0x10"
```

`apkanalyzer manifest permissions` : `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `INTERNET`, `ACCESS_NETWORK_STATE`,
`VIBRATE`, `USE_LOCATION_BUTTON`, `WAKE_LOCK`, `CAMERA`, `MODIFY_AUDIO_SETTINGS`, `RECORD_AUDIO`, `POST_NOTIFICATIONS`,
`app.manhunt.game.DYNAMIC_RECEIVER_NOT_EXPORTED_PERMISSION`. `apkanalyzer manifest min-sdk` → `26` ; `target-sdk` → `37`.

Contenu (`unzip -l`) :

```
assets/capacitor.config.json
assets/capacitor.plugins.json      (6 plugins)
assets/public/cordova.js
assets/public/cordova_plugins.js
assets/public/index.html           (placeholder)
classes.dex
lib/arm64-v8a|armeabi-v7a|x86|x86_64/lib*.so
AndroidManifest.xml
```

Ressources (`aapt2 dump resources`, noms raccourcis par AGP 9) :

```
color/ic_launcher_background 0x7f05006d
drawable/splash              0x7f070138
mipmap/ic_launcher           0x7f0d0001
mipmap/ic_launcher_foreground 0x7f0d0002
mipmap/ic_launcher_round     0x7f0d0003
style/AppTheme               0x7f11000b
style/AppTheme.NoActionBar   0x7f11000c
style/AppTheme.NoActionBarLaunch 0x7f11000d
  android:background=@drawable/splash
  postSplashScreenTheme=@style/AppTheme.NoActionBar
  windowSplashScreenAnimatedIcon=@mipmap/ic_launcher_foreground
```

Dex (`apkanalyzer dex packages --defined-only`) : `app.manhunt.game.MainActivity` présent ;
`onPermissionRequest` et `onGeolocationPermissionsShowPrompt` présents ; `mapping.txt` R8 confirme
`app.manhunt.game.MainActivity$ManhuntChromeClient` (renommé en classes courtes par R8).

Autres contrôles :

```
zipalign -c -P 16 4 release/Manhunt-Android-v1.0.0.apk   -> OK (4 octets, pages 16 Ko)
unzip -tq release/Manhunt-Android-v1.0.0.apk             -> No errors detected in compressed data
```

## 7. iOS — validations statiques

| Commande / script | Résultat |
| --- | --- |
| `python3` + `plistlib.load('ios/App/App/Info.plist')` | `plist keys: 27`, `bundle name: Manhunt`, `ATS: {NSAllowsArbitraryLoads: True, NSAllowsArbitraryLoadsInWebContent: True, NSAllowsLocalNetworking: True}`, 6 descriptions d'usage + `NSLocalNetworkUsageDescription` présentes |
| parsing `LaunchScreen.storyboard` (`xml.etree`) | OK, apparence `dark`, fond `#090b0f` |
| script Node de contrôle `ios/` | `pbxproj bundle id: app.manhunt.game`, `public in Resources: true`, `CapApp-SPM ref: true`, accolades 48/48, parenthèses 25/25 ; 7 packages SPM locaux résolus avec `Package.swift` ; `public/index.html`, `capacitor.config.json`, `config.xml`, `Info.plist` présents ; JSON Assets valides ; 3 PNG Splash présents |
| `bash -n scripts/package-ios-unsigned.sh` et `bash -n scripts/build-android.sh` | OK |
| `python3 -c "import yaml; yaml.safe_load(open('.github/workflows/ios-unsigned-ipa.yml'))"` | `YAML OK` — déclencheurs `workflow_dispatch`, `push` ; job `build-ios-unsigned` sur `macos-latest`, 9 étapes |
| `bash scripts/package-ios-unsigned.sh --skip-sync` (sur Linux) | Refus explicite attendu, code de sortie 1 : « Ce script nécessite macOS + Xcode (xcodebuild)… » |

Non exécuté (impossible sur Linux) : `xcodebuild`, résolution SPM par Xcode, `codesign`, création
réelle de l'IPA, installation sur iPhone.

---

## 8. Build release v2.0.0 (25 décembre 2026)

### 8.1 Versions & synchronisation Capacitor

| Cible | Valeurs v2.0.0 |
| --- | --- |
| `package.json` / `package-lock.json` | `"version": "2.0.0"` |
| `android/app/build.gradle` | `versionCode 3`, `versionName "2.0.0"` |
| `ios/App/App.xcodeproj/project.pbxproj` | `MARKETING_VERSION = 2.0.0`, `CURRENT_PROJECT_VERSION = 3` (Debug & Release) |
| `public/sw.js` / `server/routes.js` | cache `manhunt-v2.0.0`, `/api/health` → `2.0.0` |
| `npx cap sync` | Android + iOS synchronisés (6 plugins Capacitor 9.x) ; parité SHA-256 `dist/index.html` = `ios/App/App/public/index.html` = `APK/assets/public/index.html` (`1afd3e91…4ff57ef7`) ; bundles `index-DY2H_8_M.js` (858 Ko) + `index-Bk_mYnKI.css` (174 Ko) |

### 8.2 APK Android signé v2.0.0

Commande : `npm run build && npx cap sync && bash scripts/build-android.sh --skip-web --skip-sync` (`BUILD SUCCESSFUL in 32s`, R8 actif).

- Artefact : `release/Manhunt-Android-v2.0.0.apk` — **6 312 906 octets** (6,1 Mo)
- SHA-256 : `43c3c60496187e8a16ceaa09afd396a3f47be2abe3f4943742afbaeac2789708`
- Signature (`apksigner verify --verbose --print-certs`) : **Verifies**, schéma v2, RSA 2048, cert SHA-256 `361828df0b688406607e12462f65cf6b99a1c92b136ad7767a35ed27671780e3`
- Intégrité : `zipalign -c -P 16 4` OK, `unzip -tq` OK, `aapt2 dump badging` → `app.manhunt.game`, `versionCode='3'`, `versionName='2.0.0'`, `targetSdkVersion='37'`, 4 ABI (`arm64-v8a`, `armeabi-v7a`, `x86`, `x86_64`)
- Correctifs natifs intégrés : `MainActivity.java` (handoff splash natif Android 12+ sans `setOnExitAnimationListener` + pont `@Keep` `ManhuntChromeBridge` pour couleur de barre d'état/gestes Android 15 en mode Clair/Sombre/Nuit) et conservation R8 dans `android/app/proguard-rules.pro`.

### 8.3 Vérifications statiques iOS v2.0.0 (prêt Xcode / CI GitHub Actions)

- `ios/App/App/Info.plist` : XML/plist valide (27 clés, `CFBundleShortVersionString=$(MARKETING_VERSION)`, `CFBundleVersion=$(CURRENT_PROJECT_VERSION)`, ATS local + 7 descriptions FR).
- `ios/App/App/Base.lproj/LaunchScreen.storyboard` : XML valide, fond `#080b10`, emblème `Splash` centré `144×144pt`.
- `ios/App/App/capacitor.config.json` : `#080b10`, `launchShowDuration: 0`, 6 plugins.
- `ios/App/App/Assets.xcassets` : `AppIcon-512@2x.png` `1024×1024` RGB (`alpha=false`), `Splash.imageset` 3 PNG `512×512`.
- `project.pbxproj` : accolades 48/48, parenthèses 25/25, `CapApp-SPM/Package.swift` valide, `.github/workflows/ios-unsigned-ipa.yml` YAML valide, `scripts/package-ios-unsigned.sh` syntaxe bash OK.

### 8.4 Configuration Speechify TTS via Proton Pass (`scripts/sync-speechify-key.sh`)

Script exécutable (`chmod +x scripts/sync-speechify-key.sh`) permettant d'injecter `SPEECHIFY_API_KEY` et `SPEECHIFY_MODEL=simba-3.5` dans `.env` (`chmod 600`) directement depuis Proton Pass CLI sans jamais afficher ni tracer la clé :

```bash
PROTON_PASS_KEY_PROVIDER=fs pass-cli login
./scripts/sync-speechify-key.sh
```

## 9. Build release v2.1.0 (25 décembre 2026)

- Versions : `package.json`/`package-lock.json` → `2.1.0`, Android `versionCode 4` / `versionName "2.1.0"`, iOS `MARKETING_VERSION = 2.1.0` / `CURRENT_PROJECT_VERSION = 4` (Debug & Release).
- Commande : `npm run build && npx cap sync && bash scripts/build-android.sh --skip-web --skip-sync` (`BUILD SUCCESSFUL in 43s`, R8 actif).
- Artefact : `release/Manhunt-Android-v2.1.0.apk` — **6 758 464 octets** (6,45 Mo)
- SHA-256 : `fb01d1c6bddbe13c88f13c21f7c8d3f1f3b91fd73e5d6acf37fb9808e6f86ac5`
- Signature (`apksigner verify --verbose --print-certs`) : **Verifies** (schéma v2, RSA 2048, cert SHA-256 `361828df0b688406607e12462f65cf6b99a1c92b136ad7767a35ed27671780e3`).
- Alignement & badging : `zipalign -c -P 16 4` OK, `aapt2 dump badging` → `app.manhunt.game`, `versionCode='4'`, `versionName='2.1.0'`, `minSdkVersion:'26'`, `targetSdkVersion:'37'`.
- Parité `index.html` SHA-256 (`dist/` = `ios/App/App/public/` = `APK/assets/public/`) : `f741f3e5d3d06c01a69576582929393211e8e14baea142df8242bfd557400a30`.
- Smoke test live Android 15 (AVD `manhunt`, Pixel 7 API 35) : **MapLibre GL JS 3D** natif (OpenFreeMap Paris 3D, 2D/3D, Nuit/Clair/Satellite Hybride Google, Stack Pin `+2`, modale hors-ligne + badge coche), `ManhuntChromeBridge` Clair/Sombre, Boutique, Console GM, isolation chat privé (`HIDER_READ_HIDERS 200` / `GM_READ_HIDERS 403`), `/api/tts/cue/hunt_start?lang=zh&gender=male` (`200 audio/mpeg`), 0 `FATAL EXCEPTION` / 0 erreur JS.
