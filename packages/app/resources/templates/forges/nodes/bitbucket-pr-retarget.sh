set -eu
export GIT_ASKPASS=/bin/false GCM_INTERACTIVE=never GIT_TERMINAL_PROMPT=0
repo="$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME"
branch="$PECORE_JOB_BRANCH"
api="https://api.bitbucket.org/2.0/repositories/$repo"

credentials=$(printf 'protocol=https\nhost=bitbucket.org\n\n' | GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_ASKPASS=/bin/false git credential fill 2>/dev/null) || exit 1
user=$(printf '%s\n' "$credentials" | sed -n 's/^username=//p')
password=$(printf '%s\n' "$credentials" | sed -n 's/^password=//p')
[ -n "$user" ] && [ -n "$password" ] || exit 1
escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}
basic_auth() {
  printf 'user = "%s:%s"\n' "$(escape "$user")" "$(escape "$password")"
}
bearer_auth() {
  printf 'header = "Authorization: Bearer %s"\n' "$(escape "$password")"
}
request() {
  method=$1
  path=$2
  payload=${3-}
  if [ -n "$payload" ]; then
    if response=$(basic_auth | curl -sS -f --config - -X "$method" -H 'Content-Type: application/json' -d "$payload" "$api$path" 2>/dev/null); then
      printf '%s\n' "$response"
      return 0
    fi
    bearer_auth | curl -sS -f --config - -X "$method" -H 'Content-Type: application/json' -d "$payload" "$api$path"
  else
    if response=$(basic_auth | curl -sS -f --config - -X "$method" "$api$path" 2>/dev/null); then
      printf '%s\n' "$response"
      return 0
    fi
    bearer_auth | curl -sS -f --config - -X "$method" "$api$path"
  fi
}

query=$(printf 'source.branch.name="%s"' "$branch" | jq -sRr @uri)
pull_requests=$(request GET "/pullrequests?state=OPEN&pagelen=50&q=$query") || exit 1
id=$(printf '%s\n' "$pull_requests" | jq -r --arg branch "$branch" '[.values[]? | select(.source.branch.name == $branch)][0].id // empty')
[ -n "$id" ] || exit 0
payload=$(jq -nc --arg target "$PECORE_JOB_TARGET" '{destination:{branch:{name:$target}}}')
request PUT "/pullrequests/$id" "$payload" >/dev/null
