#!/usr/bin/env bash
#
# Backup diario de la BD de LUCI (Mongo en el contenedor luci-mongo).
#
# El Mongo del EC2 se perdio en la migracion de AWS (15/Jul/2026) y hasta el
# 1/Ago/2026 el homelab no tenia ninguna copia: el unico ejemplar de los 21.946
# codigos TARIC y de las declaraciones vivia en un bind mount sobre disco sin
# RAID. Este script cierra ese agujero.
#
# Uso: ./backup-mongo.sh   (sin argumentos; lo lanza el LaunchAgent
#      es.strixai.homelab.backup-luci a las 03:30)
#
# 25-sep-2026: portado al Mac Studio (macOS). Sin GNU stat/numfmt; destino en
# ~/homelab-backups. Original del ProBook en backup-mongo.sh.bak-probook.

# 29-dic-2026: las copias se cifran (AES-256) antes de tocar el disco. Para
# restaurar: ver «Copias» en DEPLOY.md. Sin copias.key no se pueden abrir.

set -Eeuo pipefail
umask 077
export PATH="/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin"

readonly CONTAINER="luci-mongo"
readonly DB="luci"
readonly DEST="${HOME}/homelab-backups/luci"
readonly RETENTION_DAYS=30
readonly STAMP="$(date +%Y%m%d-%H%M%S)"
readonly ARCHIVE="${DEST}/luci-${STAMP}.archive.gz.enc"
readonly CLAVE="${HOME}/luis/Documentos/Logistic/claves-luci/copias.key"
readonly LOG="${DEST}/backup.log"

human() { awk -v b="$1" 'BEGIN{split("B K M G T",u);i=1;while(b>=1024&&i<5){b/=1024;i++}printf("%.1f%s",b,u[i])}'; }

log() { echo "[$(date '+%Y-%m-%d %H:%M:%S')] $*" | tee -a "$LOG"; }

# Cualquier fallo debe ser ruidoso y no dejar un archivo a medias que parezca
# un backup valido.
on_error() {
  log "ERROR: backup FALLIDO en linea ${1} (exit ${2})"
  [[ -f "$ARCHIVE" ]] && rm -f "$ARCHIVE" && log "Archivo parcial eliminado: ${ARCHIVE}"
  exit "${2}"
}
trap 'on_error ${LINENO} $?' ERR

cifrar()    { /usr/bin/openssl enc -aes-256-cbc -pbkdf2 -iter 200000 -salt -pass "file:${CLAVE}"; }
descifrar() { /usr/bin/openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 -pass "file:${CLAVE}"; }

mkdir -p "$DEST"

if [[ ! -s "$CLAVE" ]]; then
  log "ERROR: falta la clave de cifrado ${CLAVE}. Backup abortado."
  exit 1
fi

if ! docker inspect -f '{{.State.Running}}' "$CONTAINER" 2>/dev/null | grep -q true; then
  log "ERROR: el contenedor ${CONTAINER} no esta corriendo. Backup abortado."
  exit 1
fi

log "Iniciando backup de '${DB}' desde ${CONTAINER}"

# --archive a stdout: evita escribir dentro del contenedor y necesitar un docker cp.
docker exec "$CONTAINER" mongodump --db="$DB" --archive --gzip | cifrar > "$ARCHIVE"

# Un dump vacio pesa unos pocos cientos de bytes; por debajo de 1 KB algo fue mal
# aunque mongodump haya devuelto 0.
readonly SIZE=$(wc -c < "$ARCHIVE" | tr -d " ")
if (( SIZE < 1024 )); then
  log "ERROR: el archivo resultante es sospechosamente pequeno (${SIZE} bytes)."
  rm -f "$ARCHIVE"
  exit 1
fi

# Verificar la copia cifrada: gzip -t la descifra y lee entera (detecta clave
# equivocada, corte o corrupcion). El --dryRun comprueba ademas que Mongo reconoce
# el volcado, pero deja de leer tras la cabecera: el corte de tuberia que eso
# provoca en openssl no es un fallo.
descifrar < "$ARCHIVE" | gzip -t
{ descifrar < "$ARCHIVE" 2>/dev/null || true; } | docker exec -i "$CONTAINER" mongorestore --archive --gzip --dryRun >/dev/null 2>&1
log "Backup OK: ${ARCHIVE} ($(human "$SIZE")) - integridad verificada"

# Retencion: borrar copias mas viejas que RETENTION_DAYS.
readonly DELETED=$(find "$DEST" -name 'luci-*.archive.gz*' -mtime "+${RETENTION_DAYS}" -print -delete | wc -l)
(( DELETED > 0 )) && log "Retencion: ${DELETED} copia(s) de mas de ${RETENTION_DAYS} dias eliminadas"

log "Copias actuales: $(find "$DEST" -name 'luci-*.archive.gz*' | wc -l) ocupando $(du -sh "$DEST" | cut -f1)"
