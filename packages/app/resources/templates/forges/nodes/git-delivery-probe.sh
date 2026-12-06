set -eu
mkdir -p .pecore
draft=$(jq -ce '.pull_request')
branch="$PECORE_JOB_BRANCH"
target="$PECORE_JOB_TARGET"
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
printf '%s\n' "$draft" > .pecore/delivery-pull-request.json
printf '%s\n' '{"state":"delivered"}'
