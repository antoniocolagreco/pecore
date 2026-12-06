set -eu
mkdir -p .pecore
draft=$(jq -ce '.pull_request')
title=$(printf '%s\n' "$draft" | jq -er '.title')
body=$(printf '%s\n' "$draft" | jq -r '.body')
repo="$PECORE_PROJECT_REPO_NAME"
branch="$PECORE_JOB_BRANCH"
target="$PECORE_JOB_TARGET"
profile="${AWS_PROFILE:?Delivery needs the project's AWS profile.}"
region=$(printf '%s' "${PECORE_PROJECT_REPO_URL:-}" | sed -n 's#.*git-codecommit[^.]*\.\([a-z0-9-]*\)\.amazonaws\.com.*#\1#p')

aws_cli() {
  if [ -n "$region" ]; then
    AWS_PAGER="" AWS_CLI_AUTO_PROMPT=off aws --profile "$profile" --region "$region" "$@"
  else
    AWS_PAGER="" AWS_CLI_AUTO_PROMPT=off aws --profile "$profile" "$@"
  fi
}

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
ids=$(aws_cli codecommit list-pull-requests --repository-name "$repo" --pull-request-status OPEN --output json --query 'pullRequestIds' | jq -r '.[]?' | sort -u) || exit 1
pr=""
for candidate_id in $ids; do
  candidate=$(aws_cli codecommit get-pull-request --pull-request-id "$candidate_id" --output json | jq -c '.pullRequest')
  source=$(printf '%s\n' "$candidate" | jq -r '.pullRequestTargets[0].sourceReference // empty')
  if [ "$source" = "$branch" ] || [ "$source" = "refs/heads/$branch" ]; then
    pr=$(printf '%s\n' "$candidate" | jq -c --arg title "$title" --arg body "$body" '
      select(.title == $title and ((.description // "") | rtrimstr("\n")) == ($body | rtrimstr("\n")))')
    break
  fi
done
if [ -n "$pr" ]; then
  printf '%s\n' "$pr" | jq -c --arg title "$title" --arg body "$body" '{title:$title,body:$body}' > .pecore/delivery-pull-request.json
  domain="amazonaws.com"
  case "$PECORE_PROJECT_REPO_URL" in *.amazonaws.com.cn*) domain="amazonaws.com.cn" ;; esac
  id=$(printf '%s\n' "$pr" | jq -r '.pullRequestId')
  jq -c --arg url "https://${region}.console.${domain}/codesuite/codecommit/repositories/${repo}/pull-requests/${id}" '. + {url: $url}' .pecore/delivery-pull-request.json > .pecore/delivery-pull-request.next
  mv .pecore/delivery-pull-request.next .pecore/delivery-pull-request.json
  printf '%s\n' '{"state":"delivered"}'
else
  printf '%s\n' '{"state":"needed"}'
fi
