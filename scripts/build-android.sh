#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Manhunt — build de l'APK Android signé (release)
#
# Usage :
#   bash scripts/build-android.sh              # build web (npm run build) + sync + APK
#   bash scripts/build-android.sh --skip-web   # réutilise le dist/ existant (placeholder ou build précédent)
#   bash scripts/build-android.sh --skip-sync  # ne refait pas npx cap sync android
#
# Prérequis :
#   - JDK 21 (JAVA_HOME)
#   - Android SDK avec platform-tools, platforms;android-37.0, build-tools;37.0.0
#     (ANDROID_HOME, ou android/local.env, ou android/local.properties)
#   - android/keystore.properties + keystore de signature (voir docs/NATIVE.md)
#
# Sortie : release/Manhunt-Android-v<version>.apk (signé, vérifié avec apksigner)
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SKIP_WEB=0
SKIP_SYNC=0
for arg in "$@"; do
  case "$arg" in
    --skip-web) SKIP_WEB=1 ;;
    --skip-sync) SKIP_SYNC=1 ;;
    -h|--help)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
      exit 0
      ;;
    *)
      echo "Option inconnue : $arg (voir --help)" >&2
      exit 2
      ;;
  esac
done

log()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

# --- 1. Environnement ------------------------------------------------------
# Surcharge locale optionnelle (non versionnée) : android/local.env
if [ -f "$ROOT_DIR/android/local.env" ]; then
  # shellcheck disable=SC1091
  set -a; source "$ROOT_DIR/android/local.env"; set +a
fi

if [ -z "${JAVA_HOME:-}" ] || [ ! -x "${JAVA_HOME}/bin/java" ]; then
  if [ -x /usr/lib/jvm/java-21-openjdk-amd64/bin/java ]; then
    export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
  elif command -v /usr/libexec/java_home >/dev/null 2>&1; then
    export JAVA_HOME="$(/usr/libexec/java_home -v 21 2>/dev/null || true)"
  fi
fi
[ -n "${JAVA_HOME:-}" ] && [ -x "${JAVA_HOME}/bin/java" ] || fail "JDK 21 introuvable. Installez openjdk-21-jdk-headless (Linux) ou JDK 21 (macOS) et exportez JAVA_HOME."
export PATH="$JAVA_HOME/bin:$PATH"

JAVA_MAJOR="$("$JAVA_HOME/bin/java" -version 2>&1 | sed -nE 's/.*version "([0-9]+).*/\1/p' | head -1)"
if [ -z "$JAVA_MAJOR" ] || [ "$JAVA_MAJOR" -lt 21 ]; then
  fail "Java 21+ requis (détecté : ${JAVA_MAJOR:-inconnu}). AGP 9 / Gradle 9.8 de Capacitor 9 ne supporte pas les JDK plus anciens."
fi

# Android SDK : variable d'env, sinon local.env, sinon emplacement par défaut du projet.
if [ -z "${ANDROID_HOME:-}" ] && [ -d /opt/android-sdk ]; then
  export ANDROID_HOME=/opt/android-sdk
fi
[ -n "${ANDROID_HOME:-}" ] || fail "ANDROID_HOME non défini (SDK Android introuvable). Voir docs/NATIVE.md."
export ANDROID_SDK_ROOT="${ANDROID_SDK_ROOT:-$ANDROID_HOME}"
[ -d "$ANDROID_HOME" ] || fail "SDK Android introuvable dans $ANDROID_HOME"

if [ -x "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" ] && [ ! -d "$ANDROID_HOME/platforms/android-37.0" ]; then
  warn "Plateforme Android 37 absente — installation via sdkmanager..."
  yes | "$ANDROID_HOME/cmdline-tools/latest/bin/sdkmanager" "platforms;android-37.0" "build-tools;37.0.0" >/dev/null
fi

echo "JAVA_HOME=$JAVA_HOME (Java $JAVA_MAJOR)"
echo "ANDROID_HOME=$ANDROID_HOME"

# --- 2. Build web ----------------------------------------------------------
if [ "$SKIP_WEB" -eq 0 ]; then
  log "Build de l'application web (npm run build)"
  npm run build
else
  warn "--skip-web : réutilisation du dossier dist/ existant."
fi

[ -f "$ROOT_DIR/dist/index.html" ] || fail "dist/index.html introuvable. Lancez 'npm run build' (sans --skip-web) d'abord."

PLACEHOLDER=0
if grep -q "Build natif de démonstration" "$ROOT_DIR/dist/index.html" 2>/dev/null; then
  PLACEHOLDER=1
  warn "dist/index.html est encore le PLACEHOLDER de démonstration : cet APK n'est PAS l'application finale."
fi

# --- 3. Sync Capacitor -----------------------------------------------------
if [ "$SKIP_SYNC" -eq 0 ]; then
  log "Synchronisation Capacitor (npx cap sync android)"
  npx cap sync android
fi

# --- 4. Signature ----------------------------------------------------------
[ -f "$ROOT_DIR/android/keystore.properties" ] || fail "android/keystore.properties manquant. Copiez android/keystore.properties.example et renseignez votre keystore (docs/NATIVE.md)."

# --- 5. Build Gradle release ----------------------------------------------
log "Assemblage de l'APK release (./gradlew assembleRelease)"
(
  cd "$ROOT_DIR/android"
  ./gradlew assembleRelease --console=plain --stacktrace
) || fail "Échec de ./gradlew assembleRelease. Vérifiez les versions JDK/Gradle/AGP et la connexion réseau (voir docs/NATIVE.md)."

APK_SRC="$ROOT_DIR/android/app/build/outputs/apk/release/app-release.apk"
if [ ! -f "$APK_SRC" ]; then
  if [ -f "$ROOT_DIR/android/app/build/outputs/apk/release/app-release-unsigned.apk" ]; then
    fail "APK non signé produit (app-release-unsigned.apk) : vérifiez signingConfigs.release dans android/app/build.gradle."
  fi
  fail "APK release introuvable ($APK_SRC)."
fi

# --- 6. Copie + vérification ----------------------------------------------
VERSION="${MANHUNT_VERSION:-$(node -p "require('./package.json').version" 2>/dev/null || echo 1.0.0)}"
OUT_DIR="$ROOT_DIR/release"
OUT_APK="$OUT_DIR/Manhunt-Android-v${VERSION}.apk"
mkdir -p "$OUT_DIR"
cp -f "$APK_SRC" "$OUT_APK"

APKSIGNER="$(find "$ANDROID_HOME/build-tools" -maxdepth 2 -name apksigner 2>/dev/null | sort -V | tail -1 || true)"
if [ -n "$APKSIGNER" ] && [ -x "$APKSIGNER" ]; then
  log "Vérification de la signature ($APKSIGNER)"
  "$APKSIGNER" verify --verbose --print-certs "$OUT_APK"
fi

log "APK prêt : $OUT_APK"
ls -lh "$OUT_APK"
if command -v sha256sum >/dev/null 2>&1; then
  sha256sum "$OUT_APK"
fi
if [ "$PLACEHOLDER" -eq 1 ]; then
  warn "RAPPEL : cet APK embarque le dist/index.html placeholder. Reconstruisez avec le vrai frontend : bash scripts/build-android.sh"
fi
