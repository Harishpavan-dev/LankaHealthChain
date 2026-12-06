#!/usr/bin/env bash
# Run inside the Keycloak container after the configured realm is ready.
set -euo pipefail

realm="${LHC_KEYCLOAK_REALM:-lankahealthchain}"
theme=lankahealthchain
if [[ ! "$realm" =~ ^[a-zA-Z0-9_-]+$ ]] || [[ "$realm" == master ]]; then
  echo "ERROR: Expected the LankaHealthChain application realm." >&2
  exit 1
fi

if [[ ! -r "/opt/keycloak/themes/$theme/login/theme.properties" ]]; then
  echo "ERROR: Keycloak login theme $theme is missing from the container." >&2
  exit 1
fi

auth_dir="$(mktemp -d)"
trap 'rm -f -- "$auth_dir/kcadm.config"; rmdir -- "$auth_dir"' EXIT
config="$auth_dir/kcadm.config"
kcadm=/opt/keycloak/bin/kcadm.sh
relative_path="${KC_HTTP_RELATIVE_PATH:-}"
server="http://127.0.0.1:8080${relative_path%/}"

if ! "$kcadm" config credentials --config "$config" --server "$server" --realm master \
  --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1; then
  echo "ERROR: Keycloak administrator authentication failed. Check that .env.ec2 matches the current master-realm administrator." >&2
  exit 1
fi

# --no-merge sends just the two managed fields. Startup import skips a realm that already exists.
"$kcadm" update "realms/$realm" --config "$config" --no-merge \
  -s "loginTheme=$theme" -s 'displayName=LankaHealthChain'
echo "Keycloak realm $realm uses the $theme login theme."
