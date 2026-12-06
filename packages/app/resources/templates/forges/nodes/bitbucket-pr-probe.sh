set -eu
export GIT_ASKPASS=/bin/false GCM_INTERACTIVE=never GIT_TERMINAL_PROMPT=0
mkdir -p .pecore
draft=$(jq -ce '.pull_request')
title=$(printf '%s\n' "$draft" | jq -er '.title')
body=$(printf '%s\n' "$draft" | jq -r '.body')
repo="$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME"
branch="$PECORE_JOB_BRANCH"
target="$PECORE_JOB_TARGET"
api="https://api.bitbucket.org/2.0/repositories/$repo"

git fetch --no-tags --no-recurse-submodules --no-write-fetch-head origin "+refs/heads/$target:refs/remotes/origin/$target" >/dev/null 2>&1
if ! git merge-base --is-ancestor "refs/remotes/origin/$target" HEAD; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
local_head=$(git rev-parse HEAD)
remote=$(git ls-remote --refs origin "refs/heads/$branch" | sed -n '1s/[[:space:]].*//p')
if [ -z "$remote" ] || [ "$remote" != "$local_head" ]; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi

credentials=$(printf 'protocol=https\nhost=bitbucket.org\n\n' | GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_ASKPASS=/bin/false git credential fill 2>/dev/null) || {
  printf '%s\n' 'Bitbucket needs your Git credentials for bitbucket.org.' >&2
  exit 1
}
user=$(printf '%s\n' "$credentials" | sed -n 's/^username=//p')
password=$(printf '%s\n' "$credentials" | sed -n 's/^password=//p')
[ -n "$user" ] && [ -n "$password" ] || {
  printf '%s\n' 'Bitbucket needs your Git credentials for bitbucket.org.' >&2
  exit 1
}
config=$(mktemp "${TMPDIR:-/tmp}/pecore-bitbucket.XXXXXX")
chmod 600 "$config"
trap 'rm -f "$config"' EXIT
escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}
write_basic() {
  printf 'user = "%s:%s"\n' "$(escape "$user")" "$(escape "$password")" > "$config"
}
write_bearer() {
  printf 'header = "Authorization: Bearer %s"\n' "$(escape "$password")" > "$config"
}
request() {
  method=$1
  path=$2
  write_basic
  if response=$(curl -sS -f -K "$config" -X "$method" "$api$path" 2>/dev/null); then
    printf '%s\n' "$response"
    return 0
  fi
  write_bearer
  curl -sS -f -K "$config" -X "$method" "$api$path"
}

query=$(printf 'source.branch.name="%s"' "$branch" | jq -sRr @uri)
pull_requests=$(request GET "/pullrequests?state=OPEN&pagelen=50&q=$query") || exit 1
id=$(printf '%s\n' "$pull_requests" | jq -r --arg branch "$branch" '[.values[]? | select(.source.branch.name == $branch and .state == "OPEN")][0].id // empty')
[ -n "$id" ] || {
  printf '%s\n' '{"state":"needed"}'
  exit 0
}
pr=$(request GET "/pullrequests/$id") || exit 1
match=$(printf '%s\n' "$pr" | jq -r --arg title "$title" --arg body "$body" --arg head "$local_head" '
  select((.draft // false) == false and .source.commit.hash == $head and .title == $title
    and ((.summary.raw // .rendered.description.raw // "") | rtrimstr("\n")) == ($body | rtrimstr("\n"))) | .links.html.href')
[ -n "$match" ] || {
  printf '%s\n' '{"state":"needed"}'
  exit 0
}
statuses=$(request GET "/pullrequests/$id/statuses?pagelen=100") || exit 1
if printf '%s\n' "$statuses" | jq -e '[.values[]? | .state] | any(. == "INPROGRESS" or . == "FAILED" or . == "STOPPED")' >/dev/null 2>&1; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
printf '%s\n' "$pr" | jq -c --arg title "$title" --arg body "$body" --arg url "$match" '{title:$title,body:$body,url:$url}' > .pecore/delivery-pull-request.json
printf '%s\n' '{"state":"delivered"}'
