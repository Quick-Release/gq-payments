#!/usr/bin/env bash
# Each run owns its Compose project and ephemeral ports.
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p ../../test-results
export PACKAGES
PACKAGES=$(mktemp -d "$(cd ../../test-results && pwd)/media.XXXXXXXX")
project="gq-media-$(node -p 'crypto.randomUUID()')"
compose() { docker compose -p "$project" -f compose.yaml "$@"; }
cleanup() {
  compose down -v -t 1
  rm -rf "$PACKAGES"
}
trap cleanup EXIT
chmod 755 "$PACKAGES"
cp composer.json "$PACKAGES/"
composer update -d "$PACKAGES" --no-interaction --no-progress --no-plugins --no-scripts
mkdir "$PACKAGES/gq-config"
if [[ -n ${GQ_PLUGINS_DIR:-} ]]; then
  git -C "$GQ_PLUGINS_DIR/gq-config" archive v0.6.2 | tar -x -C "$PACKAGES/gq-config"
else
  git clone --quiet --depth 1 --branch v0.6.2 git@github.com:Quick-Release/gq-config.git "$PACKAGES/gq-config"
fi

compose up -d --wait
endpoint="http://$(compose port shop 8080)"
compose exec -T shop sh /checkout/tests/remote-uploads/install.sh "$endpoint"
shop_id=$(compose ps -q shop)
node test.mjs "$endpoint" "$shop_id"
