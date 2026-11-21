#!/bin/bash
# Deploys one image tag. Runs on the server as root, started by bootstrap.sh (see deploy/README.md).
# Needs in the environment: AWS_REGION, ECR_REPOSITORY. Optional: ENVIRONMENT (default production).
# Secret values are never printed.
set -euo pipefail

TAG="${1:?usage: deploy.sh <image tag>}"
: "${AWS_REGION:?AWS_REGION is not set}"
: "${ECR_REPOSITORY:?ECR_REPOSITORY is not set}"
ENVIRONMENT="${ENVIRONMENT:-production}"
export HOME="${HOME:-/root}"

APP_DIR=/opt/flare-crm
ENV_FILE="$APP_DIR/.env"
PREVIOUS_TAG_FILE="$APP_DIR/.previous_tag"
SSM_PATH="/flare-crm/${ENVIRONMENT}/"
KEEP_IMAGES=5
HEALTH_TIMEOUT=90
# Must outlast the database connection timeout (about 30 s); worst case deploy stays well under the 900 s SSM limit.
SETTLE_TIME=60

cd "$(dirname "$0")"

# ---- 1. Runtime settings: SSM Parameter Store -> /opt/flare-crm/.env (mode 600) ----
echo "Reading parameters under ${SSM_PATH}"
umask 077
TMP_ENV="$(mktemp "$APP_DIR/.env.XXXXXX")"
trap 'rm -f "$TMP_ENV"' EXIT
aws ssm get-parameters-by-path --path "$SSM_PATH" --recursive --with-decryption --region "$AWS_REGION" --output json |
  python3 env_from_ssm.py "$TMP_ENV"
chmod 600 "$TMP_ENV"
mv "$TMP_ENV" "$ENV_FILE"
trap - EXIT

SITE_DOMAIN="$(grep -m1 '^SITE_DOMAIN=' "$ENV_FILE" | cut -d= -f2-)"

# ---- 2. ECR login and pull ----
REGISTRY="$(aws sts get-caller-identity --query Account --output text).dkr.ecr.${AWS_REGION}.amazonaws.com"
export ECR_IMAGE="${REGISTRY}/${ECR_REPOSITORY}"
export IMAGE_TAG="$TAG"
export SITE_DOMAIN
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "$REGISTRY"
docker pull "${ECR_IMAGE}:${TAG}"

# ---- 3. Remember the tag that is running now (kept only if it differs from the new one) ----
RUNNING_ID="$(docker compose ps -q app 2>/dev/null || true)"
if [ -n "$RUNNING_ID" ]; then
  RUNNING_IMAGE="$(docker inspect --format '{{.Config.Image}}' "$RUNNING_ID" 2>/dev/null || true)"
  RUNNING_TAG="${RUNNING_IMAGE##*:}"
  if [ -n "$RUNNING_TAG" ] && [ "$RUNNING_TAG" != "$TAG" ]; then
    echo "$RUNNING_TAG" > "$PREVIOUS_TAG_FILE"
  fi
fi

# ---- 4. Start the new version ----
# --force-recreate so a changed Caddyfile (bind mount) or env file is always picked up.
echo "Starting ${ECR_REPOSITORY}:${TAG}"
docker compose up -d --force-recreate --remove-orphans

# ---- 5. Wait for the app's health check, then check it stays up; roll back on failure ----
# Print the app's recent logs, restart the previous tag if there is one, and fail the deploy.
fail_and_rollback() {
  echo "ERROR: $1" >&2
  docker compose logs --tail 50 app >&2 || true
  if [ -s "$PREVIOUS_TAG_FILE" ]; then
    PREVIOUS_TAG="$(cat "$PREVIOUS_TAG_FILE")"
    echo "Rolling back to ${PREVIOUS_TAG}" >&2
    export IMAGE_TAG="$PREVIOUS_TAG"
    docker compose up -d --force-recreate --remove-orphans >&2 || true
  else
    echo "No previous tag recorded (first deploy?), nothing to roll back to." >&2
  fi
  exit 1
}

app_health() {
  local id
  id="$(docker compose ps -q app || true)"
  docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$id" 2>/dev/null || echo missing
}

healthy=0
STATUS=unknown
deadline=$((SECONDS + HEALTH_TIMEOUT))
while [ "$SECONDS" -lt "$deadline" ]; do
  STATUS="$(app_health)"
  if [ "$STATUS" = "healthy" ]; then healthy=1; break; fi
  sleep 3
done
[ "$healthy" -eq 1 ] || fail_and_rollback "the app did not become healthy within ${HEALTH_TIMEOUT}s (last status: ${STATUS})."
echo "App is healthy."

# /api/health only proves the process is up. A wrong database URI makes the app exit after Mongoose's connection
# timeout (about 30 s), so wait longer than that and check the container did not restart.
echo "Stability check: waiting ${SETTLE_TIME}s"
sleep "$SETTLE_TIME"
APP_ID="$(docker compose ps -q app || true)"
RUNNING="$(docker inspect --format '{{.State.Running}}' "$APP_ID" 2>/dev/null || echo false)"
RESTARTS="$(docker inspect --format '{{.RestartCount}}' "$APP_ID" 2>/dev/null || echo unknown)"
STATUS="$(app_health)"
if [ "$RUNNING" != "true" ] || [ "$STATUS" != "healthy" ] || [ "$RESTARTS" != "0" ]; then
  fail_and_rollback "the app is not stable after ${SETTLE_TIME}s (running: ${RUNNING}, health: ${STATUS}, restarts: ${RESTARTS}). A wrong MONGODB_URI is the usual cause."
fi
echo "Stability check passed (running, healthy, 0 restarts after ${SETTLE_TIME}s)."

# Informational only: through Caddy over HTTPS. A failure here (for example a certificate that is still being issued)
# does not fail the deploy.
if command -v curl >/dev/null 2>&1; then
  if curl -fsS -o /dev/null --max-time 10 -k --resolve "${SITE_DOMAIN}:443:127.0.0.1" "https://${SITE_DOMAIN}/api/health"; then
    echo "HTTPS check through Caddy: OK"
  else
    echo "WARNING: HTTPS check through Caddy failed. Check DNS, ports 80/443 and 'docker compose logs caddy'." >&2
  fi
fi

# ---- 6. Prune: keep the newest few images so a rollback does not need a pull ----
docker images "$ECR_IMAGE" --format '{{.Repository}}:{{.Tag}}' | tail -n +$((KEEP_IMAGES + 1)) | xargs -r docker rmi >/dev/null 2>&1 || true
docker image prune -f >/dev/null || true

echo "Deployed ${TAG}"
