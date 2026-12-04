#!/usr/bin/env bash
# Registers Game Night as an OIDC client in Authelia (one-time). Run with sudo:
#   sudo ~/game-night/deploy/register-authelia-client.sh
# Backs up configuration.yml, inserts the client after the last existing client,
# validates the result inside the authelia container, then restarts Authelia.
set -euo pipefail
CONF=/path/to/authelia/configuration.yml
HERE=$(cd "$(dirname "$0")" && pwd)
STAGED="$(dirname "$CONF")/configuration.yml.gamenight-staged"

if grep -q "client_id: 'game-night'" "$CONF"; then echo "game-night is already registered in Authelia."; exit 0; fi
SECRET=$(grep '^OIDC_CLIENT_SECRET=' "$HERE/../.env" | cut -d= -f2-)
HASH=$(docker exec authelia authelia crypto hash generate pbkdf2 --variant sha512 --password "$SECRET" | sed -n 's/^Digest: //p')
[ -n "$HASH" ] || { echo "could not hash the client secret"; exit 1; }

BACKUP="$CONF.bak-gamenight-$(date +%Y%m%d-%H%M%S)"
cp -p "$CONF" "$BACKUP"
python3 - "$CONF" "$HASH" "$STAGED" <<'EOF'
import sys
conf, digest, staged = sys.argv[1:]
s = open(conf).read()
anchor = "\ndefinitions:"
assert s.count(anchor) == 1, "could not find the 'definitions:' section"
block = f"""      # Game Night: signing in is only needed to START a room;
      # invited players join without an account. Any Authelia user may sign in.
      # Secret (plain): OIDC_CLIENT_SECRET in ~/game-night/.env.
      - client_id: 'game-night'
        client_name: 'Game Night'
        client_secret: '{digest}'
        public: false
        authorization_policy: 'one_factor'
        require_pkce: true
        pkce_challenge_method: 'S256'
        redirect_uris:
          - 'https://games.example.com/auth/callback'
        scopes: ['openid', 'profile', 'email']
        token_endpoint_auth_method: 'client_secret_basic'
        consent_mode: 'implicit'
"""
head, tail = s.split(anchor)
open(staged, "w").write(head.rstrip("\n") + "\n" + block + anchor + tail)
EOF
docker exec authelia authelia validate-config --config /config/configuration.yml.gamenight-staged
cat "$STAGED" > "$CONF" # keep owner and mode
rm -f "$STAGED"
docker restart authelia >/dev/null
for i in $(seq 1 30); do
  if curl -fsS http://127.0.0.1:9091/api/health >/dev/null 2>&1; then echo "Authelia is back up with the game-night client. Backup: $BACKUP"; exit 0; fi
  sleep 2
done
echo "Authelia did not come back healthy. Restore with: cp -p '$BACKUP' '$CONF' && docker restart authelia"; exit 1
