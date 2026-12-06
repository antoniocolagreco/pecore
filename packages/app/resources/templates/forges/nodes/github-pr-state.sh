set -eu
repo="$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME"
url=$(gh pr list --repo "$repo" --head "$PECORE_JOB_BRANCH" --state all --json url,state --jq '[.[] | select(.state == "OPEN" or .state == "MERGED" or .state == "CLOSED")][0].url // empty')
[ -n "$url" ] || exit 0
gh pr view "$url" --repo "$repo" --json url,state,isDraft,mergeable,reviewDecision,baseRefName,comments,reviews \
  | jq -c '{
      url: .url,
      state: (if .state == "MERGED" then "merged" elif .state == "CLOSED" then "closed" else "open" end),
      draft: (if .isDraft then "draft" else "ready" end),
      mergeable: (if .mergeable == "CONFLICTING" then "conflicting" elif .mergeable == "MERGEABLE" then "clean" else "unknown" end),
      review: (if .reviewDecision == "CHANGES_REQUESTED" then "changes_requested" elif .reviewDecision == "APPROVED" then "approved" else "none" end),
      base: .baseRefName,
      comments: ([.comments[]? | { id: (.id | tostring), author: (if (.author | type) == "object" then (.author.login // null) else (.author // null) end), body: .body, createdAt: .createdAt }] + [.reviews[]? | select((.body // "") | length > 0) | { id: (.id | tostring), author: (if (.author | type) == "object" then (.author.login // null) else (.author // null) end), body: .body, createdAt: (.submittedAt // null) }]),
      checkedAt: (now * 1000 | floor)
    }'
