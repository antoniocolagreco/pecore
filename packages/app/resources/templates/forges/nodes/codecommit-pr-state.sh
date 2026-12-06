set -eu
repo="$PECORE_PROJECT_REPO_NAME"
branch="$PECORE_JOB_BRANCH"
profile="${AWS_PROFILE:?Pull request state needs the project's AWS profile.}"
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

pull_requests=""
for status in OPEN CLOSED; do
  raw_ids=$(command_output list-pull-requests --repository-name "$repo" --pull-request-status "$status" --output json --query 'pullRequestIds') || exit 1
  ids=$(printf '%s\n' "$raw_ids" | jq -r '.[]?' | sort -u)
  for id in $ids; do
    candidate=$(command_output get-pull-request --pull-request-id "$id" --output json) || exit 1
    candidate=$(printf '%s\n' "$candidate" | jq -c '.pullRequest')
    source=$(printf '%s\n' "$candidate" | jq -r '.pullRequestTargets[0].sourceReference // empty')
    if [ "$source" = "$branch" ] || [ "$source" = "refs/heads/$branch" ]; then
      pull_requests="$pull_requests$candidate
"
    fi
  done
done
pr=$(printf '%s' "$pull_requests" | jq -c '[select(.pullRequestId != null)] | sort_by(.creationDate // "") | last // empty')
[ -n "$pr" ] || exit 0
id=$(printf '%s\n' "$pr" | jq -er '.pullRequestId')
state=$(printf '%s\n' "$pr" | jq -r '.pullRequestStatus')
merged=$(printf '%s\n' "$pr" | jq -r '.pullRequestTargets[0].mergeMetadata.isMerged // false')
mergeable="unknown"
if [ "$state" = "OPEN" ]; then
  destination=$(printf '%s\n' "$pr" | jq -r '.pullRequestTargets[0].destinationCommit // empty')
  source_commit=$(printf '%s\n' "$pr" | jq -r '.pullRequestTargets[0].sourceCommit // empty')
  if [ -n "$destination" ] && [ -n "$source_commit" ]; then
    if conflicts=$(command_output get-merge-conflicts --repository-name "$repo" --source-commit-specifier "$source_commit" --destination-commit-specifier "$destination" --merge-option THREE_WAY_MERGE --output json); then
      if printf '%s\n' "$conflicts" | jq -e '.mergeable == true' >/dev/null 2>&1; then
        mergeable="clean"
      elif printf '%s\n' "$conflicts" | jq -e '.mergeable == false' >/dev/null 2>&1; then
        mergeable="conflicting"
      fi
    fi
  fi
fi
comments=$(command_output get-comments-for-pull-request --pull-request-id "$id" --repository-name "$repo" --output json 2>/dev/null) || comments='{"commentsForPullRequestData":[]}'
[ -n "$region" ] || region="${AWS_REGION:-${AWS_DEFAULT_REGION:-us-east-1}}"
domain="amazonaws.com"
case "$PECORE_PROJECT_REPO_URL" in *.amazonaws.com.cn*) domain="amazonaws.cn" ;; esac
jq -cn --argjson pr "$pr" --argjson comments "$comments" --arg state "$state" --arg merged "$merged" --arg mergeable "$mergeable" --arg url "https://${region}.console.${domain}/codesuite/codecommit/repositories/${repo}/pull-requests/${id}" '{
  url: $url,
  state: (if $state == "OPEN" then "open" elif $merged == "true" then "merged" else "closed" end),
  draft: "ready",
  mergeable: $mergeable,
  review: "unknown",
  base: ($pr.pullRequestTargets[0].destinationReference // ""),
  comments: [($comments.commentsForPullRequestData // [])[]?.comments[]? | select(.deleted != true) | {
    id: (.commentId | tostring),
    author: ((.authorArn // "") | split("/") | last),
    body: (.content // ""),
    createdAt: (.creationDate // null)
  }],
  checkedAt: (now * 1000 | floor)
}'
