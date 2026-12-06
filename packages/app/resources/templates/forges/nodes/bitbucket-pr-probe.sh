set -eu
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

credentials=$(printf 'protocol=https\nhost=bitbucket.org\n\n' | GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never git credential fill 2>/dev/null) || {
  printf '%s\n' 'Bitbucket needs your Git credentials for bitbucket.org.' >&2
  exit 1
}
user=$(printf '%s\n' "$credentials" | sed -n 's/^username=//p')
password=$(printf '%s\n' "$credentials" | sed -n 's/^password=//p')
[ -n "$user" ] && [ -n "$password" ] || {
  printf '%s\n' 'Bitbucket needs your Git credentials for bitbucket.org.' >&2
  exit 1
}
request() {
  method=$1
  path=$2
  if response=$(curl -sS -f -u "$user:$password" -X "$method" "$api$path" 2>/dev/null); then
    printf '%s\n' "$response"
  else
    curl -sS -f -H "Authorization: Bearer $password" -X "$method" "$api$path"
  fi
}

query=$(printf 'source.branch.name="%s"' "$branch" | jq -sRr @uri)
pull_requests=$(request GET "/pullrequests?state=OPEN&pagelen=50&q=$query") || exit 1
pr=$(printf '%s\n' "$pull_requests" | jq -c --arg branch "$branch" --arg title "$title" --arg body "$body" --arg head "$local_head" '
  [.values[]? | select(.source.branch.name == $branch and .state == "OPEN" and (.draft // false) == false
    and .source.commit.hash == $head and .title == $title
    and ((.description // "") | rtrimstr("\n")) == ($body | rtrimstr("\n")))][0] // empty')
[ -n "$pr" ] || {
  printf '%s\n' '{"state":"needed"}'
  exit 0
}
id=$(printf '%s\n' "$pr" | jq -er '.id')
statuses=$(request GET "/pullrequests/$id/statuses?pagelen=100" 2>/dev/null) || statuses='{"values":[]}'
if printf '%s\n' "$statuses" | jq -e '[.values[]? | .state] | any(. == "INPROGRESS")' >/dev/null 2>&1; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
if printf '%s\n' "$statuses" | jq -e '[.values[]? | .state] | any(. == "FAILED" or . == "STOPPED")' >/dev/null 2>&1; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
printf '%s\n' "$pr" | jq -c --arg title "$title" --arg body "$body" '{title:$title,body:$body,url:.links.html.href}' > .pecore/delivery-pull-request.json
printf '%s\n' '{"state":"delivered"}'
