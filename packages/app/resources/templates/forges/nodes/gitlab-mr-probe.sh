set -eu
mkdir -p .pecore
draft=$(jq -ce '.pull_request')
title=$(printf '%s\n' "$draft" | jq -er '.title')
body=$(printf '%s\n' "$draft" | jq -r '.body')
repo="$PECORE_PROJECT_REPO_URL"
git fetch --no-tags --no-recurse-submodules --no-write-fetch-head origin "+refs/heads/$PECORE_JOB_TARGET:refs/remotes/origin/$PECORE_JOB_TARGET" >/dev/null 2>&1
if ! git merge-base --is-ancestor "refs/remotes/origin/$PECORE_JOB_TARGET" HEAD; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
requests=$(glab mr list -R "$repo" --source-branch "$PECORE_JOB_BRANCH" --all --output json)
iid=$(printf '%s\n' "$requests" | jq -r '[.[] | select(.state == "opened")][0].iid // empty')
if [ -z "$iid" ]; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
mr=$(glab mr view "$iid" -R "$repo" --output json)
local_head=$(git rev-parse HEAD)
match=$(printf '%s\n' "$mr" | jq -r --arg title "$title" --arg body "$body" --arg head "$local_head" '
  select((.draft // false) == false and .sha == $head and .title == $title
    and ((.description // "") | rtrimstr("\n")) == ($body | rtrimstr("\n"))) | .web_url')
if [ -z "$match" ]; then
  printf '%s\n' '{"state":"needed"}'
  exit 0
fi
status=$(printf '%s\n' "$mr" | jq -r '.head_pipeline.status // "success"')
case "$status" in
  success|skipped|manual) ;;
  *) printf '%s\n' '{"state":"needed"}'; exit 0 ;;
esac
printf '%s\n' "$mr" | jq -c --arg url "$(printf '%s\n' "$mr" | jq -er '.web_url')" '{title:.title,body:(.description // ""),url:$url}' > .pecore/delivery-pull-request.json
printf '%s\n' '{"state":"delivered"}'
