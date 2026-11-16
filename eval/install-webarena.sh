#!/usr/bin/env bash


# Installs and configures the WebArena evaluation environment.
# Including Incus and Docker, site images, and Wikipedia data.
# 
# Minimum resource requirements:
# 
# WEBARENA_CPU=2
# WEBARENA_MEMORY=8GiB
# WEBARENA_DISK=100GiB

set -euo pipefail


ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DATA="$ROOT/eval/.sites"            # /project/eval/.sites in the instance; the .zim is served from here
VM="${WEBARENA_INSTANCE:-webarena}"
TYPE=container
[[ "${1:-}" == "--vm" ]] && TYPE=vm
# Site images: WebArena-Verified's optimized builds of the original images (Docker Hub)
IMAGES=(am1n3e/webarena-verified-shopping am1n3e/webarena-verified-shopping_admin
        am1n3e/webarena-verified-reddit am1n3e/webarena-verified-gitlab)
KIWIX="ghcr.io/kiwix/kiwix-serve:3.3.0"
# Wikipedia: the official Kiwix release WebArena uses, verified by its published SHA-256.
# Kiwix no longer serves it; Academic Torrents does (BitTorrent, via aria2c if installed).
ZIM="wikipedia_en_all_maxi_2022-05.zim"
ZIM_SHA256="f12163513307893c87fd75009b1d61677bae675627eaadf4cb0fa63953eea021"
ZIM_TORRENT="https://academictorrents.com/download/ab13148ab9b64f11c9548fb87bf05f8ce64cb15a.torrent"
ZIM_MIRRORS=(
  "http://metis.lti.cs.cmu.edu/webarena-images/$ZIM"
)


log() { echo "[install-webarena] $*"; }
vm() { incus exec "$VM" -- "$@"; }

for cmd in incus curl; do
  command -v "$cmd" >/dev/null || { echo "[install-webarena] '$cmd' not found" >&2; exit 1; }
done
[[ -e "$ROOT/eval/webarena/.git" ]] || { echo "[install-webarena] run: git submodule update --init eval/webarena" >&2; exit 1; }

download_zim() {
  local f="$DATA/$ZIM" url
  [[ -f "$f.verified" ]] && return 0
  if [[ ! -f "$f" || -f "$f.aria2" ]] && command -v aria2c >/dev/null; then
    log "downloading $ZIM via BitTorrent ($ZIM_TORRENT)"
    aria2c --dir="$DATA" --continue=true --seed-time=0 --follow-torrent=mem "$ZIM_TORRENT" \
      || log "BitTorrent download failed"
  fi
  if [[ ! -f "$f" || -f "$f.aria2" ]]; then
    for url in "${ZIM_MIRRORS[@]}"; do
      log "downloading $ZIM from $url"
      curl -fL --retry 5 -C - -o "$f.part" "$url" && mv "$f.part" "$f" && break
      log "failed: $url"
    done
  fi
  if [[ ! -f "$f" || -f "$f.aria2" ]]; then
    echo "[install-webarena] $ZIM unavailable: install aria2 (e.g. sudo dnf install aria2) and rerun," \
         "or save the file as $f and rerun, or evaluate with --without-wikipedia" >&2
    return 1
  fi
  log "verifying SHA-256 (takes a few minutes)"
  if ! echo "$ZIM_SHA256  $f" | sha256sum -c --quiet; then
    echo "[install-webarena] $ZIM checksum mismatch; delete it and rerun" >&2
    return 1
  fi
  touch "$f.verified"
}


# 1. Instance
if ! incus info "$VM" >/dev/null 2>&1; then
  limits=(-c limits.cpu="${WEBARENA_CPU:-8}" -c limits.memory="${WEBARENA_MEMORY:-16GiB}")
  if [[ "$TYPE" == vm ]]; then
    log "creating VM $VM"
    incus launch images:ubuntu/24.04 "$VM" --vm "${limits[@]}" -d root,size="${WEBARENA_DISK:-500GiB}"
  else
    log "creating container $VM"
    incus launch images:ubuntu/24.04 "$VM" "${limits[@]}" -c security.nesting=true \
      -c security.syscalls.intercept.mknod=true -c security.syscalls.intercept.setxattr=true
  fi
else
  incus start "$VM" 2>/dev/null || true
fi
for i in $(seq 60); do
  vm true 2>/dev/null && break
  if [[ $i == 60 ]]; then
    echo "[install-webarena] $VM did not become reachable. Last error:" >&2
    vm true || true
    incus list "$VM" >&2
    exit 1
  fi
  log "Waiting for $VM ($((i * 5))s)"; sleep 5
done
vm cloud-init status --wait >/dev/null 2>&1 || true

# 2. Project mount
mkdir -p "$DATA"
if ! incus config device get "$VM" project source >/dev/null 2>&1; then
  log "mounting $ROOT at /project"
  incus config device add "$VM" project disk source="$ROOT" path=/project
fi
until vm test -f /project/eval/eval_webarena/sites.py 2>/dev/null; do log "waiting for /project"; sleep 2; done

# 3. Docker and Flask in the instance
if ! vm sh -c 'command -v docker >/dev/null && python3 -c "import flask"' 2>/dev/null; then
  log "installing docker.io and python3-flask in $VM"
  vm sh -c 'apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y -q docker.io python3-flask'
fi

# 4. Site images
for img in "${IMAGES[@]}" "$KIWIX"; do
  if vm docker image inspect "$img" >/dev/null 2>&1; then
    log "$img already pulled"
  else
    log "pulling $img"
    vm docker pull "$img"
  fi
done

# 5. Wikipedia data
if download_zim; then
  log "WebArena installation complete."
else
  log "WebArena installation complete; without Wikipedia."
fi