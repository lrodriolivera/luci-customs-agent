# Despliegue LUCI — homelab

Produccion corre en el **Mac Studio**, en `~/homelab/luci` (antes en el ProBook, `/srv/homelab/luci`),
con los contenedores `luci-backend`, `luci-frontend`, `luci-ai`, `luci-mongo` y `luci-redis`,
expuesto via Cloudflare.

Este directorio es un **checkout de git** del repo Forgejo
`https://git.strixai.ai/strixai/luci-customs-agent` (rama `main`).

Convertido el 1/Ago/2026. Antes era una copia manual de ficheros, y por eso
varios cambios hechos aqui (SMTP de Resend, el fix de `formaRepresentacion`
de AEAT, toda la migracion a Bedrock del ai-service, los Dockerfile) vivieron
meses sin estar en el repo.

## Actualizar a la ultima version

```bash
cd ~/homelab/luci
git pull
docker compose build luci-backend luci-frontend luci-ai
docker compose up -d
```

Construir solo lo que cambio es mas rapido: `docker compose build luci-backend`.

## Antes de tocar nada

```bash
git status    # debe estar limpio salvo lo no versionado (ver abajo)
git log -1    # que version corre
```

Si `git status` muestra ficheros modificados, **alguien edito el servidor a
mano**. Eso vuelve a abrir el agujero que esta conversion cerro: commitea o
descarta esos cambios antes de seguir.

## Lo que NO esta en git (y debe seguir aqui)

| Ruta | Que es |
|---|---|
| `backend/.env` | Credenciales: Bedrock, Resend, AEAT, Stripe, JWT |
| `ai-service/.env` | Credenciales de Bedrock |
| `certs/strixai_fnmt.p12` | Certificado FNMT de firma AEAT |
| `data/` | Uploads, registros y la base anterior sin cifrar (`data/mongo`) |
| `~/luis/Documentos/Logistic/claves-luci/` | Claves de cifrado de la base y de las copias |

Estan en `.gitignore`, asi que `git pull` y `git reset --hard` no los tocan.
Aun asi, **no hay copia de estos ficheros fuera de esta maquina**: si el disco
muere, el `.env` y el certificado se pierden. El certificado se puede
reemitir; el `.env` habria que reconstruirlo a mano.

## Claves

| Fichero (`~/luis/Documentos/Logistic/claves-luci/`, permisos 600) | Que abre |
|---|---|
| `mongo.key` | La base de datos (volumen `luci-mongo-cifrado`) |
| `copias.key` | Las copias `luci-*.archive.gz.enc` |

**Sin estas claves los datos no se pueden recuperar.** Hay que guardar una copia
fuera de esta maquina, y nunca junto a las copias de seguridad. Los mensajes
llevan ademas un cifrado propio con `PII_ENCRYPTION_KEY` (`backend/.env`), que
tambien hay que guardar.

Limite: las claves estan en el mismo equipo, cuyo disco no usa FileVault. El
cifrado protege los ficheros de la base y las copias por separado, no frente a
quien se lleve el equipo entero. `data/uploads` (documentos) no esta cifrado.

## Copias

`backup-mongo.sh` corre a diario a las 03:30 (LaunchAgent
`es.strixai.homelab.backup-luci`) y deja en `~/homelab-backups/luci/` copias
cifradas con AES-256, con 30 dias de retencion. Cubre **solo Mongo**, no los
`.env`, los certificados ni las claves.

Restaurar una copia:

```bash
/usr/bin/openssl enc -d -aes-256-cbc -pbkdf2 -iter 200000 \
  -pass file:$HOME/luis/Documentos/Logistic/claves-luci/copias.key -in COPIA.archive.gz.enc \
  | docker exec -i luci-mongo mongorestore --archive --gzip --drop
```

## Los .env no se hornean en la imagen

Los tres servicios tienen `.dockerignore` que excluye `.env`. Las credenciales
llegan en tiempo de ejecucion por `env_file` del compose. Antes del 1/Ago los
`COPY . .` metian el `.env` dentro de la imagen, dejando los secretos en una
capa que viaja con cualquier copia de esa imagen.
