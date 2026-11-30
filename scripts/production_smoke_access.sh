#!/usr/bin/env bash
set -euo pipefail
install -d -m 700 ~/.ssh
printf '%s\n' "$SSH_KNOWN_HOSTS" > ~/.ssh/known_hosts
chmod 600 ~/.ssh/known_hosts
key="$(mktemp)"
trap 'shred -u "$key" 2>/dev/null || rm -f "$key"' EXIT
printf '%s\n' "$SSH_PRIVATE_KEY" > "$key"
remote=(ssh -i "$key" -o IdentitiesOnly=yes -o BatchMode=yes
  -o UserKnownHostsFile="$HOME/.ssh/known_hosts" -p "$PROD_PORT" "$PROD_USER@$PROD_HOST")
if [[ "$1" == issue ]]; then
  token="$("${remote[@]}" docker exec uzstock-web python -m scripts.production_smoke_session issue)"
  [[ "$token" =~ ^[A-Za-z0-9_-]{43}$ ]] || { echo 'Invalid smoke session response' >&2; exit 1; }
  echo "::add-mask::$token"
  printf 'E2E_SMOKE_TOKEN=%s\n' "$token" >> "$GITHUB_ENV"
elif [[ "$1" == cleanup ]]; then
  printf '%s' "$E2E_SMOKE_TOKEN" | "${remote[@]}" docker exec -i uzstock-web python -m scripts.production_smoke_session cleanup
else
  exit 2
fi
