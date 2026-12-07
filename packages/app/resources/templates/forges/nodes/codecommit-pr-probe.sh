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
command_output() {
  error_file=$(mktemp "${TMPDIR:-/tmp}/pecore-codecommit.XXXXXX")
  if output=$(aws_cli codecommit "$@" 2>"$error_file"); then
    rm -f "$error_file"
    printf '%s\n' "$output"
    return 0
  fi
  cat "$error_file" >&2
  rm -f "$error_file"
  return 1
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
raw_ids=$(command_output list-pull-requests --repository-name "$repo" --pull-request-status OPEN --output json --query 'pullRequestIds') || exit 1
ids=$(printf '%s\n' "$raw_ids" | jq -r '.[]?' | sort -u)
pr=""
for candidate_id in $ids; do
  candidate=$(command_output get-pull-request --pull-request-id "$candidate_id" --output json) || exit 1
  candidate=$(printf '%s\n' "$candidate" | jq -c '.pullRequest')
  source=$(printf '%s\n' "$candidate" | jq -r '.pullRequestTargets[0].sourceReference // empty')
  if [ "$source" = "$branch" ] || [ "$source" = "refs/heads/$branch" ]; then
    pr=$(printf '%s\n' "$candidate" | jq -c --arg title "$title" --arg body "$body" '
      select(.title == $title and ((.description // "") | rtrimstr("\n")) == ($body | rtrimstr("\n")))')
    break
  fi
done
if [ -n "$pr" ]; then
  [ -n "$region" ] || region="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
  domain="amazonaws.com"
  case "$PECORE_PROJECT_REPO_URL" in *.amazonaws.com.cn*) domain="amazonaws.cn" ;; esac
  id=$(printf '%s\n' "$pr" | jq -r '.pullRequestId')
  url="https://${region}.console.${domain}/codesuite/codecommit/repositories/${repo}/pull-requests/${id}"
  printf '%s\n' "$pr" | jq -c --arg title "$title" --arg body "$body" --arg url "$url" '{title:$title,body:$body,url:$url}' > .pecore/delivery-pull-request.json
  printf '%s\n' '{"state":"delivered"}'
else
  printf '%s\n' '{"state":"needed"}'
fi
