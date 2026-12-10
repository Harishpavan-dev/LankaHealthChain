#!/usr/bin/env bash
# Run inside the Keycloak container after the configured realm is ready.
set -euo pipefail

realm="${LHC_KEYCLOAK_REALM:-lankahealthchain}"
theme=lankahealthchain
demo_password="${LHC_PUBLIC_DEMO_PASSWORD:-}"

# These subjects are shared with the database seed. Never replace the associated users.
demo_accounts=(
  'patient 11111111-1111-4111-8111-111111111111 patient@example.invalid patient'
  'doctor 22222222-2222-4222-8222-222222222222 doctor@example.invalid doctor'
  'admin 33333333-3333-4333-8333-333333333333 admin@example.invalid network_admin'
  'hospital 44444444-4444-4444-8444-444444444444 hospital.venus@example.invalid hospital_admin'
  'auditor 55555555-5555-4555-8555-555555555555 auditor.demo@example.invalid security_auditor'
  'researcher 66666666-6666-4666-8666-666666666666 researcher.demo@example.invalid researcher'
)

if [[ ! "$realm" =~ ^[a-zA-Z0-9_-]+$ ]] || [[ "$realm" == master ]]; then
  echo "ERROR: Expected the LankaHealthChain application realm." >&2
  exit 1
fi

if [[ -n "$demo_password" ]]; then
  if [[ "${LHC_SHOW_DEMO_USERNAMES:-}" != true || "${LHC_DEMO_CONSENT_MODE:-}" != local-demo ||
    "${LHC_DEMO_RESEARCH_MODE:-}" != synthetic-demo ]] ||
    [[ ! "$demo_password" =~ ^[a-zA-Z0-9._!~-]{12,64}$ ]]; then
    echo "ERROR: Public demo accounts require local-demo consent, synthetic-demo research, and a public password using 12 to 64 letters, digits, or ._!~-" >&2
    exit 1
  fi

  operator_subjects="${LHC_CARDANO_OPERATOR_SUBJECTS:-}"
  operator_subjects="${operator_subjects//[[:space:]]/}"
  for account in "${demo_accounts[@]}"; do
    read -r username subject _ <<< "$account"
    if [[ ",$operator_subjects," == *",$subject,"* ]]; then
      echo "ERROR: Demo account $username is configured as a Cardano operator. Use a separate signer account." >&2
      exit 1
    fi
  done
fi

if [[ "${LHC_DEMO_CONSENT_MODE:-}" == midnight ]]; then
  if [[ -z "${CONSENT_KEYCLOAK_CLIENT_SECRET:-}" ]]; then
    echo "ERROR: CONSENT_KEYCLOAK_CLIENT_SECRET must be set in .env.ec2 when CONSENT_MODE=midnight." >&2
    exit 1
  fi
fi

if [[ "${1:-}" == --check-config ]]; then
  exit 0
fi

if [[ ! -r "/opt/keycloak/themes/$theme/login/theme.properties" ]]; then
  echo "ERROR: Keycloak login theme $theme is missing from the container." >&2
  exit 1
fi

auth_dir="$(mktemp -d)"
trap 'rm -f -- "$auth_dir/kcadm.config" "$auth_dir/demo.config"; rmdir -- "$auth_dir"' EXIT
config="$auth_dir/kcadm.config"
kcadm=/opt/keycloak/bin/kcadm.sh
relative_path="${KC_HTTP_RELATIVE_PATH:-}"
server="http://127.0.0.1:8080${relative_path%/}"

if ! "$kcadm" config credentials --config "$config" --server "$server" --realm master \
  --user "$KC_BOOTSTRAP_ADMIN_USERNAME" --password "$KC_BOOTSTRAP_ADMIN_PASSWORD" >/dev/null 2>&1; then
  echo "ERROR: Keycloak administrator authentication failed. Check that .env.ec2 matches the current master-realm administrator." >&2
  exit 1
fi

if [[ -n "$demo_password" ]]; then
  # Validate every account before changing any passwords.
  for account in "${demo_accounts[@]}"; do
    read -r username subject email expected_role <<< "$account"
    profile=$("$kcadm" get "users/$subject" -r "$realm" --config "$config" --fields username,email,enabled)
    roles=$("$kcadm" get "users/$subject/role-mappings/realm/composite" -r "$realm" --config "$config" --fields name)
    mappings=$("$kcadm" get "users/$subject/role-mappings" -r "$realm" --config "$config")
    if ! grep -Eq "\"username\"[[:space:]]*:[[:space:]]*\"$username\"" <<< "$profile" ||
      ! grep -Fq "\"$email\"" <<< "$profile" ||
      ! grep -Eq '"enabled"[[:space:]]*:[[:space:]]*true' <<< "$profile" ||
      ! grep -Eq "\"name\"[[:space:]]*:[[:space:]]*\"$expected_role\"" <<< "$roles" ||
      grep -oE '"name"[[:space:]]*:[[:space:]]*"[^"]*"' <<< "$roles" |
        grep -Ev "\"($expected_role|default-roles-$realm|offline_access|uma_authorization)\"$" >/dev/null ||
      grep -Fq '"realm-management"' <<< "$mappings"; then
      echo "ERROR: Demo account $username does not match the enabled seed account and its expected roles." >&2
      exit 1
    fi
  done

  demo_login() {
    "$kcadm" config credentials --config "$auth_dir/demo.config" --server "$server" --realm "$realm" \
      --client lhc-test-cli --user "$1" --password "$demo_password" >/dev/null 2>&1
  }
  for account in "${demo_accounts[@]}"; do
    read -r username subject _ <<< "$account"
    if ! demo_login "$username"; then
      if ! "$kcadm" set-password --config "$config" -r "$realm" --userid "$subject" \
        --new-password "$demo_password" >/dev/null 2>&1 || ! demo_login "$username"; then
        echo "ERROR: Could not verify the configured public credentials for $username in Keycloak." >&2
        exit 1
      fi
    fi
  done
  echo "Verified credentials for all six public synthetic demo accounts."
fi

# --no-merge sends only the managed fields. Startup import skips a realm that already exists,
# so keep password recovery enabled on upgrades as well as fresh installations.
realm_args=(
  -s "loginTheme=$theme"
  -s 'displayName=LankaHealthChain'
  -s 'loginWithEmailAllowed=true'
  -s 'duplicateEmailsAllowed=false'
  -s 'resetPasswordAllowed=true'
  -s 'bruteForceProtected=true'
)
if [[ -n "${SMTP_HOST:-}" && -n "${SMTP_FROM:-}" ]]; then
  implicit_tls="false"
  [[ "${SMTP_IMPLICIT_TLS:-false}" == true ]] && implicit_tls="true"
  starttls="true"
  [[ "${SMTP_LOCAL_TEST:-false}" == true || "$implicit_tls" == true ]] && starttls="false"
  realm_args+=(
    -s "smtpServer.host=${SMTP_HOST}"
    -s "smtpServer.port=${SMTP_PORT:-465}"
    -s "smtpServer.from=${SMTP_FROM}"
    -s 'smtpServer.fromDisplayName=LankaHealthChain'
    -s "smtpServer.ssl=$implicit_tls"
    -s "smtpServer.starttls=$starttls"
    -s "smtpServer.auth=$([[ -n "${SMTP_USERNAME:-}" && -n "${SMTP_PASSWORD:-}" ]] && echo true || echo false)"
  )
  [[ -n "${SMTP_USERNAME:-}" ]] && realm_args+=( -s "smtpServer.user=${SMTP_USERNAME}" )
  [[ -n "${SMTP_PASSWORD:-}" ]] && realm_args+=( -s "smtpServer.password=${SMTP_PASSWORD}" )
fi
"$kcadm" update "realms/$realm" --config "$config" --no-merge "${realm_args[@]}"

if [[ -n "${CONSENT_KEYCLOAK_CLIENT_SECRET:-}" ]]; then
  consent_client_id="${CONSENT_KEYCLOAK_CLIENT_ID:-lhc-consent-email}"
  consent_client_uuid=$("$kcadm" get clients -r "$realm" --config "$config" -q "clientId=$consent_client_id" --fields id |
    grep -oE '"id"[[:space:]]*:[[:space:]]*"[^"]+"' | head -n1 | sed -E 's/.*"([^"]+)"$/\1/' || true)
  if [[ -z "$consent_client_uuid" ]]; then
    "$kcadm" create clients -r "$realm" --config "$config" \
      -s "clientId=$consent_client_id" \
      -s enabled=true \
      -s protocol=openid-connect \
      -s publicClient=false \
      -s clientAuthenticatorType=client-secret \
      -s "secret=$CONSENT_KEYCLOAK_CLIENT_SECRET" \
      -s serviceAccountsEnabled=true \
      -s standardFlowEnabled=false \
      -s directAccessGrantsEnabled=false >/dev/null
  else
    "$kcadm" update "clients/$consent_client_uuid" -r "$realm" --config "$config" \
      -s enabled=true \
      -s publicClient=false \
      -s clientAuthenticatorType=client-secret \
      -s "secret=$CONSENT_KEYCLOAK_CLIENT_SECRET" \
      -s serviceAccountsEnabled=true \
      -s standardFlowEnabled=false \
      -s directAccessGrantsEnabled=false >/dev/null
  fi
  "$kcadm" add-roles -r "$realm" --config "$config" \
    --uusername "service-account-$consent_client_id" \
    --cclientid realm-management \
    --rolename view-users >/dev/null
  echo "Reconciled Keycloak consent email verifier client ($consent_client_id)."
fi

echo "Keycloak realm $realm uses the $theme login theme."
