# Déploiement en ligne — `manhunt.hdbento.com`

Mise en service : **24 décembre 2026**.

## 1. Vue d'ensemble

```
Internet (HTTPS/WSS)
   │
   ▼
Cloudflare DNS (zone hdbento.com)
   │  manhunt.hdbento.com  CNAME  proxy.hdbento.com   (DNS only / nuage gris)
   ▼
VPS OVH 193.70.39.214  (ssh vps-ovh1)
   │  Nginx Proxy Manager 2.15.1 (conteneur Docker npm-npm-1, /opt/stacks/npm)
   │  proxy host #23 : manhunt.hdbento.com → http://192.168.1.69:3000
   │  TLS : certificat Let's Encrypt wildcard *.hdbento.com (npm-7) · HTTP/2 · WebSocket · HSTS
   │  client_max_body_size 100m · proxy_buffering off · timeouts 3600s
   ▼
Tunnel WireGuard (10.100.0.2 → 192.168.1.69, déjà en place sur le VPS et Proxmox rz5-1)
   ▼
Proxmox LXC 122 « manhunt » — 192.168.1.69 (Debian 13, unprivileged, 2 vCPU / 2 Go RAM / 8 Go disque)
   │  /opt/manhunt  (dépôt GitHub HdBento/manhunt, branche master)
   │  systemd : manhunt.service (utilisateur manhunt, Node 24, port 3000)
   │  /opt/manhunt/data : SQLite + uploads chiffrés + avatars
   ▼
https://manhunt.hdbento.com  →  PWA + API + Socket.IO + /downloads/Manhunt-Android-v1.0.1.apk (v1.0.0 conservé)
```

## 2. DNS Cloudflare

- Zone : `hdbento.com` (`32d14658cc883b7a2ec78163e7e841e2`).
- Enregistrement créé : `manhunt.hdbento.com` **CNAME** `proxy.hdbento.com`, TTL auto, **`proxied: false`** (DNS only), commentaire « Manhunt — LXC 122 via Nginx Proxy Manager ».
- **Pourquoi DNS only ?** La zone est configurée en SSL/TLS **Flexible** côté Cloudflare. Avec le proxy activé (nuage orange), Cloudflare joignait NPM en HTTP, qui force HTTPS → boucle de redirection 301. La majorité des sous-domaines `hdbento.com` existants utilisent déjà le mode DNS only + TLS wildcard sur NPM. Pour passer en proxy Cloudflare plus tard : régler la zone en **Full (strict)** (NPM sert un certificat Let's Encrypt valide) puis passer l'enregistrement en « Proxied ».

## 3. Proxy externe — Nginx Proxy Manager (VPS OVH)

- Accès SSH : `ssh vps-ovh1` (clé `/root/.ssh/ovh-vps1` depuis l'hôte Proxmox).
- Administration : `https://npm.hdbento.com` (ou `http://127.0.0.1:81` sur le VPS).
- Compose : `/opt/stacks/npm/docker-compose.yml` · données : `/opt/stacks/npm/data` (accès `sudo`).
- Proxy host **#23** :

| Champ | Valeur |
| --- | --- |
| Domaines | `manhunt.hdbento.com` |
| Schéma / hôte / port | `http` · `192.168.1.69` · `3000` |
| Certificat | #7 `*.hdbento.com` (Let's Encrypt, expire 23/03/2027) |
| SSL forcé / HSTS / HTTP2 | oui / oui / oui |
| WebSocket upgrade | oui |
| Config avancée | `proxy_buffering off; proxy_request_buffering off; proxy_read_timeout 3600s; proxy_send_timeout 3600s; client_max_body_size 100m;` |

- Configuration générée : `/opt/stacks/npm/data/nginx/proxy_host/23.conf` ; sauvegarde DB : `/opt/stacks/npm/data/database.sqlite.bak-manhunt-*`.
- Appliquer un changement : `ssh vps-ovh1 "sudo docker exec npm-npm-1 nginx -t && sudo docker exec npm-npm-1 nginx -s reload"`.
- Le VPS joint le LXC via WireGuard (`10.100.0.2` → `192.168.1.69`) ; test : `ssh vps-ovh1 "docker exec npm-npm-1 curl -s http://192.168.1.69:3000/api/health"`.
- Remarque : un second Nginx Proxy Manager existe dans le LXC 101 local (`192.168.1.55`) ; il n'est **pas** exposé sur l'IP publique et n'est pas utilisé pour Manhunt.

## 4. LXC applicatif (Proxmox `rz5-1`, VMID 122)

| Élément | Valeur |
| --- | --- |
| Hostname / IP | `manhunt` · `192.168.1.69/24` · gw `192.168.1.1` |
| Ressources | 2 vCPU, 2 Go RAM, 8 Go disque (`local:122/vm-122-disk-0.raw`), `onboot: 1` |
| OS | Debian 13, Node.js 24.24.0, npm 11.21.3 |
| Code | `/opt/manhunt` (clone GitHub, branche `master`) |
| Données | `/opt/manhunt/data` (`manhunt.db`, `uploads/*.enc`, `avatars/*`) — appartient à `manhunt:manhunt` |
| Secrets | `/opt/manhunt/.env` (`root:manhunt`, `640`) : `JWT_SECRET`, `MEDIA_ENCRYPTION_KEY` générés aléatoirement, `DATA_DIR`, `PUBLIC_URL=https://manhunt.hdbento.com` |
| Service | `manhunt.service` (systemd, `User=manhunt`, `ProtectSystem=strict`, `ReadWritePaths=/opt/manhunt/data`, redémarrage auto) |

### Commandes d'exploitation

```bash
# État / logs
pct exec 122 -- systemctl status manhunt --no-pager
pct exec 122 -- journalctl -u manhunt -n 100 --no-pager
pct exec 122 -- curl -s http://127.0.0.1:3000/api/health

# Redémarrer
pct exec 122 -- systemctl restart manhunt

# Mettre à jour depuis GitHub
pct exec 122 -- bash -lc 'cd /opt/manhunt && git pull && npm ci --no-audit --no-fund && npm run build && chown -R manhunt:manhunt /opt/manhunt && systemctl restart manhunt'

# Sauvegarde des données (base + vidéos chiffrées + avatars)
pct exec 122 -- tar czf /root/manhunt-data-$(date +%F).tar.gz -C /opt/manhunt data
pct pull 122 /root/manhunt-data-$(date +%F).tar.gz /root/backups/manhunt-data-$(date +%F).tar.gz  # créer /root/backups au besoin

# Console interactive dans le conteneur
pct enter 122
```

> ⚠️ Sans `MEDIA_ENCRYPTION_KEY` (dans `/opt/manhunt/.env`), les vidéos/preuves chiffrées de `uploads/` sont irrécupérables : sauvegarder `.env` avec les données.

### Accès réseau

- Le port 3000 n'est **pas** exposé sur Internet : seuls le LAN `192.168.1.0/24` et le VPS via WireGuard l'atteignent. Le seul point d'entrée public est NPM sur `193.70.39.214:443` (SNI `manhunt.hdbento.com`).
- Le serveur écoute sur `0.0.0.0:3000` (voir `server/index.js` / `server/config.js`).
- Cloudflare ne proxifiant pas le trafic, la limite d'upload est celle de NPM (100 Mo) et du serveur (`MEDIA_MAX_MB=80`).

## 5. Vérifications

```bash
curl -s https://manhunt.hdbento.com/api/health
# {"ok":true,"name":"manhunt","version":"1.0.1","time":...}

curl -sI https://manhunt.hdbento.com/ | head
# HTTP/2 200 · content-type: text/html · cache-control: no-cache · strict-transport-security...

curl -sI https://manhunt.hdbento.com/downloads/Manhunt-Android-v1.0.1.apk
# 200 · content-type: application/vnd.android.package-archive · content-length: 6665148
# (Manhunt-Android-v1.0.0.apk reste aussi servi : content-length 6665856)

curl -s "https://manhunt.hdbento.com/socket.io/?EIO=4&transport=polling"
# 0{"sid":"...","upgrades":["websocket"],...}
```

Un smoke test navigateur complet (Chromium) a validé sur le domaine public : inscription, import d'avatar PNG, création de salon, **16 tuiles Esri chargées**, connexion WSS d'un troisième joueur, ping manuel reçu par le GM, taunt, pause danger et reprise — **0 erreur console, 0 réponse ≥ 400** (captures `docs/screenshots/production-domain-*.jpg`).

**Déploiement v1.0.1 (24/12/2026, commit `ac806ec`)** : `git pull`, `npm ci`, `npm run build`, redémarrage `manhunt.service`, APK `Manhunt-Android-v1.0.1.apk` copié dans `/opt/manhunt/release/` (SHA-256 `2d0f6508…0185`). Smoke test v1.0.1 sur le domaine public (Playwright Chromium mobile 393×852 + WebKit iPhone 390×844) : HTTP 200, titre « Manhunt — Traque urbaine », aucun champ focalisé (`document.activeElement = BODY`), service worker actif `manhunt-v1.0.1` (cache `manhunt-v1.0.1-shell`), `/api/health` → `1.0.1`, APK v1.0.1 → 200 / 6 665 148 octets, **0 erreur console / 0 réponse ≥ 400**.

**Déploiement v2.1.0 (25/12/2026)** : pack vocal statique trilingue `server/assets/tts-pack/` (198 MP3 `fr`/`en`/`zh` × `male`/`female`), `SPEECHIFY_API_KEY` (`SPEECHIFY_MODEL=simba-3.5`, `SPEECHIFY_VOICE_MALE=wyatt_32`, `SPEECHIFY_VOICE_FEMALE=geffen_32`, `SPEECHIFY_DEFAULT_GENDER=female`) dans `/opt/manhunt/.env` (`root:manhunt`, `640`), service worker `manhunt-v2.1.0` (`-shell`, `-tiles`, `-tts`), APK signé `release/Manhunt-Android-v2.1.0.apk` (`6 758 464` octets, SHA-256 `fb01d1c6…f86ac5`) servi sur `/downloads/Manhunt-Android-v2.1.0.apk`.

## 6. Dépannage

| Symptôme | Cause / solution |
| --- | --- |
| Boucle 301 sur `https://manhunt.hdbento.com` | L'enregistrement Cloudflare a été remis en « Proxied » alors que la zone est en SSL Flexible. Remettre en DNS only ou passer la zone en Full (strict). |
| `404` sur `/api/...` avec `server: cloudflare` | Même cause (proxy Cloudflare + mauvais vhost) : vérifier que le DNS pointe bien vers `proxy.hdbento.com` en DNS only. |
| Écran de chargement infini côté carte | Ancienne version utilisant les tuiles OSM (403). Depuis le correctif : Esri Dark Gray. Vérifier `dist/` à jour et vider le cache PWA (le service worker sert l'ancien shell s'il n'a pas été mis à jour). |
| Erreur 502 depuis NPM | Vérifier `systemctl status manhunt` dans le LXC 122 et la route WireGuard (`ssh vps-ovh1 "docker exec npm-npm-1 curl -s http://192.168.1.69:3000/api/health"`). |
| Upload vidéo > 100 Mo refusé | Limite NPM (`client_max_body_size 100m`) et `MEDIA_MAX_MB` (80 par défaut). |
| Le service ne démarre pas après `git pull` | Relancer `npm ci && npm run build` dans `/opt/manhunt`, vérifier les droits `chown -R manhunt:manhunt /opt/manhunt`. |
