#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# Manhunt — compilation iOS NON SIGNÉE et packaging d'un IPA sideloadable
#
# À exécuter sur macOS (avec Xcode + Command Line Tools) ou dans GitHub Actions
# (macos-latest). Ne fonctionne PAS sur Linux : Xcode n'existe que sur macOS.
#
# Usage :
#   bash scripts/package-ios-unsigned.sh                 # build web + sync + pod install (si Podfile) + xcodebuild + IPA
#   bash scripts/package-ios-unsigned.sh --skip-sync     # npx cap sync ios déjà fait par l'appelant (CI)
#   bash scripts/package-ios-unsigned.sh --skip-pod-install
#   bash scripts/package-ios-unsigned.sh --skip-build    # repackage un App.app déjà compilé
#
# Sortie : release/Manhunt-iOS-unsigned.ipa (Payload/App.app, sans signature)
# ---------------------------------------------------------------------------
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT_DIR"

SKIP_SYNC=0
SKIP_POD_INSTALL=0
SKIP_BUILD=0
OUTPUT="$ROOT_DIR/release/Manhunt-iOS-unsigned.ipa"

while [ $# -gt 0 ]; do
  case "$1" in
    --skip-sync) SKIP_SYNC=1 ;;
    --skip-pod-install) SKIP_POD_INSTALL=1 ;;
    --skip-build) SKIP_BUILD=1 ;;
    --output)
      [ $# -ge 2 ] || { echo "Option --output : chemin manquant" >&2; exit 2; }
      OUTPUT="$2"
      shift
      ;;
    -h|--help)
      awk 'NR > 1 && /^#/ { sub(/^# ?/, ""); print; next } NR > 1 { exit }' "$0"
      exit 0
      ;;
    *)
      echo "Option inconnue : $1 (voir --help)" >&2
      exit 2
      ;;
  esac
  shift
done

log()  { printf '\n\033[1;36m▶ %s\033[0m\n' "$*"; }
warn() { printf '\033[1;33m⚠ %s\033[0m\n' "$*"; }
fail() { printf '\033[1;31m✖ %s\033[0m\n' "$*" >&2; exit 1; }

if [ "$(uname -s)" != "Darwin" ]; then
  fail "Ce script nécessite macOS + Xcode (xcodebuild). Sur cette machine Linux, l'IPA ne peut pas être compilé : utilisez le workflow GitHub Actions .github/workflows/ios-unsigned-ipa.yml (runner macos-latest)."
fi

IOS_DIR="$ROOT_DIR/ios/App"

# --- 1. Build web + sync Capacitor (optionnel) ------------------------------
if [ "$SKIP_SYNC" -eq 0 ]; then
  log "Build web + synchronisation Capacitor iOS"
  npm run build
  npx cap sync ios
fi
[ -f "$IOS_DIR/App/public/index.html" ] || fail "ios/App/App/public/index.html introuvable : lancez 'npx cap sync ios'."
[ -d "$IOS_DIR/App.xcodeproj" ] || fail "ios/App/App.xcodeproj introuvable."

# --- 2. CocoaPods (uniquement si un Podfile existe) -------------------------
# Capacitor 9 utilise SPM par défaut (Package.swift + App.xcodeproj, pas de Podfile).
# Le script reste compatible avec un projet Capacitor géré par CocoaPods.
USE_WORKSPACE=0
if [ -f "$IOS_DIR/Podfile" ]; then
  USE_WORKSPACE=1
  if [ "$SKIP_POD_INSTALL" -eq 0 ]; then
    log "Installation des pods (pod install)"
    command -v pod >/dev/null 2>&1 || fail "CocoaPods (pod) introuvable. Installez-le : sudo gem install cocoapods (ou brew install cocoapods)."
    (cd "$IOS_DIR" && pod install)
  fi
  [ -d "$IOS_DIR/App.xcworkspace" ] || fail "ios/App/App.xcworkspace introuvable après pod install."
else
  echo "Pas de Podfile : projet Capacitor 9 en mode SPM (App.xcodeproj + CapApp-SPM)."
fi

# --- 3. Compilation xcodebuild non signée -----------------------------------
DERIVED_DATA="$IOS_DIR/build"
APP_PATH="$DERIVED_DATA/Build/Products/Release-iphoneos/App.app"

if [ "$SKIP_BUILD" -eq 0 ]; then
  if [ "$USE_WORKSPACE" -eq 1 ]; then
    XCODE_PROJECT_ARGS=(-workspace "$IOS_DIR/App.xcworkspace")
  else
    XCODE_PROJECT_ARGS=(-project "$IOS_DIR/App.xcodeproj")
  fi

  # Résolution des dépendances SPM (packages locaux vers node_modules/@capacitor/*).
  if [ "$USE_WORKSPACE" -eq 0 ]; then
    log "Résolution des paquets Swift (xcodebuild -resolvePackageDependencies)"
    xcodebuild -resolvePackageDependencies "${XCODE_PROJECT_ARGS[@]}" -scheme App -derivedDataPath "$DERIVED_DATA" || \
      warn "Résolution explicite des paquets SPM en échec — xcodebuild retentera pendant la compilation."
  fi

  log "Compilation iOS Release non signée (xcodebuild)"
  # CODE_SIGNING_ALLOWED=NO : aucune identité de développeur, aucun compte Apple payant requis.
  xcodebuild "${XCODE_PROJECT_ARGS[@]}" \
    -scheme App \
    -configuration Release \
    -sdk iphoneos \
    -derivedDataPath "$DERIVED_DATA" \
    CODE_SIGNING_ALLOWED=NO \
    CODE_SIGNING_REQUIRED=NO \
    CODE_SIGN_IDENTITY="" \
    build
fi

if [ ! -d "$APP_PATH" ]; then
  APP_PATH="$(find "$DERIVED_DATA/Build/Products" -maxdepth 3 -type d -name "App.app" 2>/dev/null | head -1 || true)"
fi
[ -n "$APP_PATH" ] && [ -d "$APP_PATH" ] || fail "App.app introuvable (recherche dans $DERIVED_DATA/Build/Products)."

# --- 4. Packaging IPA (Payload/App.app) -------------------------------------
log "Packaging de l'IPA non signé"
mkdir -p "$(dirname "$OUTPUT")"
STAGE="$(mktemp -d "${TMPDIR:-/tmp}/manhunt-ipa.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT
mkdir -p "$STAGE/Payload"
if command -v ditto >/dev/null 2>&1; then
  ditto "$APP_PATH" "$STAGE/Payload/App.app"
else
  cp -R "$APP_PATH" "$STAGE/Payload/App.app"
fi

# Vérifications de contenu avant compression
[ -f "$STAGE/Payload/App.app/public/index.html" ] || warn "public/index.html absent de App.app : l'app n'affichera pas le frontend (npx cap sync ios a-t-il été exécuté ?)."
[ -f "$STAGE/Payload/App.app/Info.plist" ] || fail "Info.plist absent de App.app."

rm -f "$OUTPUT"
if command -v zip >/dev/null 2>&1; then
  (cd "$STAGE" && zip -qry -X "$OUTPUT" Payload)
elif command -v ditto >/dev/null 2>&1; then
  (cd "$STAGE" && ditto -c -k --norsrc --keepParent Payload "$OUTPUT")
else
  fail "Ni 'zip' ni 'ditto' disponibles pour créer l'IPA."
fi

log "IPA prêt : $OUTPUT"
ls -lh "$OUTPUT"
echo "--- Contenu (extrait) ---"
unzip -l "$OUTPUT" | grep -E 'Payload/App\.app/(Info\.plist|App$|public/index\.html|Assets\.car|capacitor\.config\.json)' | head -10 || true
if [ -f "$STAGE/Payload/App.app/Info.plist" ]; then
  echo "--- Info.plist ---"
  /usr/libexec/PlistBuddy -c "Print :CFBundleIdentifier" "$STAGE/Payload/App.app/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Print :CFBundleShortVersionString" "$STAGE/Payload/App.app/Info.plist" 2>/dev/null || true
  /usr/libexec/PlistBuddy -c "Print :CFBundleDisplayName" "$STAGE/Payload/App.app/Info.plist" 2>/dev/null || true
fi
warn "IPA NON SIGNÉ : à installer via AltStore / SideStore avec un Apple ID gratuit (re-signature 7 jours) ou Xcode (voir docs/NATIVE.md)."
