#!/bin/sh
set -eu

CONF_PATH="/tmp/cove-control-plane.conf"

trim_spaces() {
  val=$1
  val=${val#"${val%%[! ]*}"}
  val=${val%"${val##*[! ]}"}
  printf '%s' "$val"
}

RAW_URL=$(trim_spaces "${COVECODE_RELAY_URL:-}")
if [ -z "$RAW_URL" ]; then
  RAW_URL=$(trim_spaces "${T3CODE_RELAY_URL:-}")
fi

if [ -z "$RAW_URL" ]; then
  rm -f "$CONF_PATH"
  exit 0
fi

if ! NORMALIZED=$(
  printf '%s\n' "$RAW_URL" | awk '
    NR > 1 { bad = 1; exit 1 }
    /[\t\r]/ { bad = 1; exit 1 }
    {
      s = $0
      gsub(/^ +| +$/, "", s)
      sub(/\/+$/, "", s)
      s = tolower(s)
      if (s !~ /^https:\/\/(([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*)|\[[0-9a-f:]+\])(:[0-9]{1,5})?$/ &&
          s !~ /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:[0-9]{1,5})?$/) {
        bad = 1
        exit 1
      }
      if (s ~ /\]:[0-9]{1,5}$/ || (s !~ /\[/ && s ~ /:[0-9]{1,5}$/)) {
        idx = index(s, "://")
        rest = substr(s, idx + 3)
        colon = 0
        for (i = length(rest); i >= 1; i--) {
          if (substr(rest, i, 1) == ":") {
            colon = i
            break
          }
        }
        port = substr(rest, colon + 1) + 0
        if (port < 1 || port > 65535) {
          bad = 1
          exit 1
        }
        hostpart = substr(s, 1, idx + 2 + colon - 1)
        if ((s ~ /^https:\/\// && port == 443) || (s ~ /^http:\/\// && port == 80)) {
          s = hostpart
        } else {
          s = hostpart ":" port
        }
      }
      out = s
    }
    END {
      if (bad || NR != 1 || out == "") exit 1
      print out
    }
  '
); then
  echo "error: COVECODE_RELAY_URL/T3CODE_RELAY_URL must be an HTTPS origin or loopback HTTP origin without path, query, fragment, credentials, or whitespace." >&2
  exit 1
fi

cat > "$CONF_PATH" <<EOF
sub_filter_once on;
sub_filter '<meta name="cove-control-plane" content="" />' '<meta name="cove-control-plane" content="${NORMALIZED}" />';
EOF
