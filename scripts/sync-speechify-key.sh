#!/usr/bin/env bash
# Safely fetch SPEECHIFY_API_KEY from Proton Pass (`pass-cli`) into local `.env`
# without ever echoing or logging the secret value.

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
ENV_FILE="${ENV_FILE:-$ROOT_DIR/.env}"
VAULT_NAME="${PROTON_PASS_VAULT:-}"
ITEM_QUERY="${SPEECHIFY_PASS_ITEM:-speechify}"
FIELD_NAME="${SPEECHIFY_PASS_FIELD:-}"

# Use filesystem key provider by default to prevent Linux keyring session resets across subshells.
export PROTON_PASS_KEY_PROVIDER="${PROTON_PASS_KEY_PROVIDER:-fs}"
# Supply a clear audit reason when invoked by automated tooling / agents.
export PROTON_PASS_AGENT_REASON="${PROTON_PASS_AGENT_REASON:-Sync Speechify TTS API key into Manhunt local .env}"

usage() {
  cat <<'EOF'
Usage: ./scripts/sync-speechify-key.sh [options]

Safely fetches your Speechify API key from Proton Pass (`pass-cli`) and writes
SPEECHIFY_API_KEY into `.env` (chmod 600) without ever printing the secret.

Supports Proton Pass extra fields (`item.content.extra_fields[].content.Hidden`,
matching the "speechify api" item in Personal vault), Login passwords, and Notes.

Options:
  --vault <name>      Only search in this Proton Pass vault name (e.g. "Personal")
  --item <query>      Case-insensitive item title match (default: "speechify")
  --field <name>      Explicit field name inside the item (e.g. api_key, password)
  --reason <text>     Override PROTON_PASS_AGENT_REASON audit reason
  --env-file <path>   Target .env file path (default: <repo>/.env)
  -h, --help          Show this help
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --vault)
      VAULT_NAME="${2:?--vault requires a value}"
      shift 2
      ;;
    --item)
      ITEM_QUERY="${2:?--item requires a value}"
      shift 2
      ;;
    --field)
      FIELD_NAME="${2:?--field requires a value}"
      shift 2
      ;;
    --reason)
      export PROTON_PASS_AGENT_REASON="${2:?--reason requires a value}"
      shift 2
      ;;
    --env-file)
      ENV_FILE="${2:?--env-file requires a value}"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! command -v pass-cli >/dev/null 2>&1; then
  echo "Error: 'pass-cli' (Proton Pass CLI) is not installed or not in PATH." >&2
  echo "Install Proton Pass CLI first, or manually add SPEECHIFY_API_KEY=... to $ENV_FILE." >&2
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "Error: 'node' is required to parse Proton Pass JSON safely." >&2
  exit 1
fi

if ! pass-cli info >/dev/null 2>&1; then
  cat >&2 <<EOF
Error: Proton Pass CLI is not logged in.

Authenticate first (using filesystem key storage to avoid keyring mismatches):
  PROTON_PASS_KEY_PROVIDER=fs pass-cli login

Then re-run:
  $0
EOF
  exit 1
fi

echo "Searching Proton Pass for an item matching '${ITEM_QUERY}'..."

# Gather vaults (either the requested vault or all accessible vaults).
VAULTS_JSON="$(pass-cli vault list --output json 2>/dev/null || true)"
if [[ -z "$VAULTS_JSON" ]]; then
  echo "Error: Could not list Proton Pass vaults. Check your session with 'pass-cli info'." >&2
  exit 1
fi

MATCH_LINE="$(
  VAULT_FILTER="$VAULT_NAME" ITEM_QUERY="$ITEM_QUERY" node -e '
    const { execFileSync } = require("node:child_process");
    const fs = require("node:fs");
    const rawVaults = JSON.parse(fs.readFileSync(0, "utf8"));
    const vaults = Array.isArray(rawVaults)
      ? rawVaults
      : (rawVaults.vaults || rawVaults.data || []);

    const vaultFilter = (process.env.VAULT_FILTER || "").trim().toLowerCase();
    const query = (process.env.ITEM_QUERY || "speechify").trim().toLowerCase();

    const targetVaults = vaultFilter
      ? vaults.filter((v) => String(v.name || v.title || "").toLowerCase() === vaultFilter)
      : vaults;

    if (targetVaults.length === 0) {
      console.error("No matching Proton Pass vault found.");
      process.exit(2);
    }

    for (const v of targetVaults) {
      const shareId = v.share_id || v.shareId || v.id;
      const vName = v.name || v.title || shareId;
      if (!shareId) continue;
      let itemsOut = "";
      try {
        itemsOut = execFileSync("pass-cli", ["item", "list", "--share-id", String(shareId), "--output", "json"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          env: process.env,
        });
      } catch {
        continue;
      }
      let parsed;
      try { parsed = JSON.parse(itemsOut); } catch { continue; }
      const items = Array.isArray(parsed) ? parsed : (parsed.items || parsed.data || []);
      for (const item of items) {
        const title = String(
          item?.content?.title || item?.metadata?.name || item?.title || item?.name || ""
        );
        if (title.toLowerCase().includes(query)) {
          const itemId = item.id || item.item_id || item.itemId;
          if (itemId) {
            process.stdout.write(JSON.stringify({ shareId: String(shareId), itemId: String(itemId), title, vault: String(vName) }));
            process.exit(0);
          }
        }
      }
    }
    process.exit(3);
  ' <<<"$VAULTS_JSON"
)" || {
  status=$?
  if [[ "$status" -eq 3 ]]; then
    echo "Error: No Proton Pass item matching '${ITEM_QUERY}' was found." >&2
    echo "Tip: Pass --item <exact-title> or --vault <vault-name>." >&2
  fi
  exit 1
}

SHARE_ID="$(node -e 'const m = JSON.parse(process.argv[1]); process.stdout.write(m.shareId);' "$MATCH_LINE")"
ITEM_ID="$(node -e 'const m = JSON.parse(process.argv[1]); process.stdout.write(m.itemId);' "$MATCH_LINE")"
ITEM_TITLE="$(node -e 'const m = JSON.parse(process.argv[1]); process.stdout.write(m.title);' "$MATCH_LINE")"
FOUND_VAULT="$(node -e 'const m = JSON.parse(process.argv[1]); process.stdout.write(m.vault);' "$MATCH_LINE")"

echo "Found item '${ITEM_TITLE}' in vault '${FOUND_VAULT}'. Writing secret to ${ENV_FILE}..."

# Pipe item JSON directly into Node over stdin so the secret NEVER enters shell variables, argv, or stdout.
pass-cli item view --share-id "$SHARE_ID" --item-id "$ITEM_ID" --output json \
  | ENV_TARGET="$ENV_FILE" FIELD_NAME="$FIELD_NAME" node -e '
    const fs = require("node:fs");
    const path = require("node:path");
    const crypto = require("node:crypto");

    const raw = fs.readFileSync(0, "utf8");
    const parsed = JSON.parse(raw);
    const item = parsed?.item && typeof parsed.item === "object" ? parsed.item : parsed;
    const wantedField = (process.env.FIELD_NAME || "").trim().toLowerCase();

    function extractText(val) {
      if (typeof val === "string") return val.trim();
      if (val && typeof val === "object") {
        for (const k of ["Hidden", "hidden", "Text", "text", "Totp", "value", "content"]) {
          if (typeof val[k] === "string" && val[k].trim()) return val[k].trim();
        }
      }
      return "";
    }

    function extractHidden(val) {
      if (val && typeof val === "object") {
        if (typeof val.Hidden === "string" && val.Hidden.trim()) return val.Hidden.trim();
        if (typeof val.hidden === "string" && val.hidden.trim()) return val.hidden.trim();
      }
      return "";
    }

    function getExtraFields(obj) {
      const lists = [
        obj?.content?.extra_fields,
        obj?.content?.extraFields,
        obj?.extra_fields,
        obj?.extraFields,
        obj?.content?.content?.Custom?.extra_fields,
      ];
      const out = [];
      for (const list of lists) {
        if (!Array.isArray(list)) continue;
        for (const ef of list) {
          if (!ef || typeof ef !== "object") continue;
          const name = String(ef.name || ef.field_name || ef.title || "").trim();
          const hidden = extractHidden(ef.content ?? ef.value ?? ef.data);
          const value = hidden || extractText(ef.content ?? ef.value ?? ef.data);
          if (value) out.push({ name, value, isHidden: Boolean(hidden) });
        }
      }
      return out;
    }

    function collectFields(obj, out = []) {
      if (!obj || typeof obj !== "object") return out;
      if (Array.isArray(obj)) {
        for (const el of obj) collectFields(el, out);
        return out;
      }
      const fieldLabel = obj.name ?? obj.field_name ?? obj.title;
      if (typeof fieldLabel === "string" && ("content" in obj || "value" in obj || "data" in obj)) {
        const rawVal = obj.content ?? obj.value ?? obj.data;
        const hidden = extractHidden(rawVal);
        const v = hidden || extractText(rawVal);
        if (v) out.push({ name: fieldLabel, value: v, isHidden: Boolean(hidden) });
      }
      for (const [, v] of Object.entries(obj)) {
        if (v && typeof v === "object") collectFields(v, out);
      }
      return out;
    }

    function findKey(obj) {
      const extraFields = getExtraFields(obj);
      const allFields = collectFields(obj);

      if (wantedField) {
        const exactExtra = extraFields.find((f) => f.name.toLowerCase() === wantedField);
        if (exactExtra) return exactExtra.value;
        const exactAny = allFields.find((f) => f.name.toLowerCase() === wantedField);
        if (exactAny) return exactAny.value;
      }

      // 1. Prioritize Proton Pass item.content.extra_fields[].content.Hidden (exact schema of "speechify api")
      const namedHiddenExtra = extraFields.find(
        (f) => f.isHidden && /speechify|api[_ -]?key|key|secret|token|bearer/i.test(f.name)
      );
      if (namedHiddenExtra) return namedHiddenExtra.value;

      const anyHiddenExtra = extraFields.find((f) => f.isHidden);
      if (anyHiddenExtra) return anyHiddenExtra.value;

      const namedExtra = extraFields.find(
        (f) => /speechify|api[_ -]?key|key|secret|token|bearer/i.test(f.name)
      );
      if (namedExtra) return namedExtra.value;

      // 2. Any recursive field matching key/secret naming or Hidden content
      const keyField = allFields.find((f) => /speechify|api[_ -]?key|secret|token|bearer/i.test(f.name));
      if (keyField) return keyField.value;
      const anyHidden = allFields.find((f) => f.isHidden);
      if (anyHidden) return anyHidden.value;

      // 3. Login password fallback
      const content = obj?.content?.content || obj?.content || obj;
      const login = content?.Login || content?.login || obj?.login;
      if (login) {
        const pw = extractText(login.password);
        if (pw) return pw;
      }

      // 4. Note fallback
      const note = extractText(obj?.content?.note || obj?.note || content?.Note || content?.note);
      if (note) {
        const m = note.match(/SPEECHIFY_API_KEY\s*=\s*([^\s]+)/);
        if (m) return m[1].trim();
        const lines = note.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        if (lines.length === 1 && !/\s/.test(lines[0])) return lines[0];
      }
      return "";
    }

    const secret = findKey(item).replace(/[\r\n]/g, "").trim();
    if (!secret) {
      console.error("Error: Could not locate an API key field inside the Proton Pass item.");
      console.error("Tip: Re-run with --field <field-name> if your key is stored under a custom field.");
      process.exit(4);
    }

    const envPath = process.env.ENV_TARGET;
    const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, "utf8") : "";
    const lines = existing ? existing.split(/\r?\n/) : [];
    let replacedKey = false;
    let hasModel = false;

    const updated = lines.map((line) => {
      if (/^\s*SPEECHIFY_API_KEY\s*=/.test(line)) {
        replacedKey = true;
        return `SPEECHIFY_API_KEY=${secret}`;
      }
      if (/^\s*SPEECHIFY_MODEL\s*=/.test(line)) {
        hasModel = true;
      }
      return line;
    });

    if (!replacedKey) {
      if (updated.length && updated[updated.length - 1] !== "") updated.push("");
      updated.push(`SPEECHIFY_API_KEY=${secret}`);
    }
    if (!hasModel) {
      updated.push("SPEECHIFY_MODEL=simba-3.5");
    }

    const finalContent = updated.join("\n").replace(/\n*$/, "\n");
    fs.mkdirSync(path.dirname(envPath), { recursive: true });
    const tmpPath = `${envPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
    fs.writeFileSync(tmpPath, finalContent, { mode: 0o600 });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, envPath);
    fs.chmodSync(envPath, 0o600);

    console.log(`Success: Updated SPEECHIFY_API_KEY in ${envPath} (${secret.length} chars, mode 600). Secret was not printed.`);
  '

chmod 600 "$ENV_FILE"
