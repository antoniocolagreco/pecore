set -eu
mkdir -p .pecore
draft=$(jq -ce '.pull_request')
title=$(printf '%s\n' "$draft" | jq -er '.title')
body=$(printf '%s\n' "$draft" | jq -er '.body')
repo="$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME"
git fetch --no-tags --no-recurse-submodules --no-write-fetch-head origin "+refs/heads/$PECORE_JOB_TARGET:refs/remotes/origin/$PECORE_JOB_TARGET" >/dev/null 2>&1
if ! git merge-base --is-ancestor "refs/remotes/origin/$PECORE_JOB_TARGET" HEAD; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
url=$(gh pr list --repo "$repo" --head "$PECORE_JOB_BRANCH" --state open --json url --jq '.[0].url // empty')
if [ -z "$url" ]; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
view=$(gh pr view "$url" --repo "$repo" --json url,title,body,isDraft,headRefOid)
head=$(printf '%s\n' "$view" | jq -er '.headRefOid')
local_head=$(git rev-parse HEAD)
match=$(printf '%s\n' "$view" | jq -r --arg title "$title" --arg body "$body" --arg head "$local_head" '
  select(.isDraft == false and .headRefOid == $head and .title == $title
    and ((.body // "") | rtrimstr("\n")) == ($body | rtrimstr("\n"))) | .url')
if [ -z "$match" ] || [ "$head" != "$local_head" ]; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
number=${url##*/}
checks=$(gh pr checks "$number" --repo "$repo" --json name,bucket 2>/dev/null) || :
if printf '%s\n' "$checks" | jq -e 'type == "array" and any(.[]; .bucket == "pending" or .bucket == "fail" or .bucket == "cancel")' >/dev/null 2>&1; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
printf '%s\n' "$view" | jq -c --arg url "$url" '{title:.title,body:.body,url:$url}' > .pecore/delivery-pull-request.json
printf '%s\n' '{"state":"delivered"}'
