set -eu
repo="$PECORE_PROJECT_REPO_URL"
requests=$(glab mr list -R "$repo" --source-branch "$PECORE_JOB_BRANCH" --all --output json)
iid=$(printf '%s\n' "$requests" | jq -r '[.[] | select(.state == "opened" or .state == "merged" or .state == "closed")][0].iid // empty')
[ -n "$iid" ] || exit 0
glab mr view "$iid" -R "$repo" --output json \
  | jq -c '{
      url: .web_url,
      state: (if .state == "merged" then "merged" elif .state == "closed" then "closed" else "open" end),
      draft: (.draft // .work_in_progress // false),
      mergeable: (if ((.detailed_merge_status // .merge_status // "") | test("conflict|cannot_be_merged")) then "conflicting" else "clean" end),
      review: (if .blocking_discussions_resolved == false then "changes_requested" else "none" end),
      base: .target_branch,
      comments: [],
      checkedAt: (now | floor)
    }'
