#!/bin/sh
# Render runtime config for the dring SPA from container env vars before
# nginx starts. index.html loads /config.js before the React bundle so
# window.__DRING_CONFIG__ is ready before the first API request.
#
# An empty DRING_API_URL is valid — runtime-config.ts falls through to
# VITE_API_BASE_URL (if baked at build time) or derives
# `<window.location.protocol>//<window.location.hostname>:4000`.
#
# Hooked into nginx:alpine's entrypoint at:
#   /docker-entrypoint.d/40-dring-runtime-config.sh

set -eu

WEB_ROOT="${DRING_WEB_ROOT:-/usr/share/nginx/html}"
TARGET="${WEB_ROOT}/config.js"

API_URL="${DRING_API_URL:-}"
# Escape backslashes and double quotes for valid JS string literal output.
ESCAPED_API_URL=$(printf '%s' "$API_URL" | sed 's/\\/\\\\/g; s/"/\\"/g')

cat > "$TARGET" <<EOF
window.__DRING_CONFIG__ = { apiUrl: "$ESCAPED_API_URL" };
EOF

echo "dring: wrote $TARGET (apiUrl=\"$API_URL\")"
