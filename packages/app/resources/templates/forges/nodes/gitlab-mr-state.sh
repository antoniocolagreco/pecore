set -eu
repo="$PECORE_PROJECT_REPO_URL"
requests=$(glab mr list -R "$repo" --source-branch "$PECORE_JOB_BRANCH" --all --output json)
iid=$(printf '%s\n' "$requests" | jq -r '[.[] | select(.state == "opened" or .state == "merged" or .state == "closed")][0].iid // empty')
[ -n "$iid" ] || exit 0
notes=$(glab api "projects/$(printf '%s' "$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME" | jq -sRr @uri)/merge_requests/$iid/notes" 2>/dev/null || printf '[]')
glab mr view "$iid" -R "$repo" --output json \
  | jq -c --argjson notes "$notes" '{
      url: .web_url,
      state: (if .state == "merged" then "merged" elif .state == "closed" then "closed" else "open" end),
      draft: (if (.draft // .work_in_progress // false) then "draft" else "ready" end),
      mergeable: (if ((.detailed_merge_status // .merge_status // "") | test("conflict|cannot_be_merged")) then "conflicting" elif ((.detailed_merge_status // .merge_status // "") | test("mergeable|can_be_merged")) then "clean" else "unknown" end),
      review: (if .blocking_discussions_resolved == false then "changes_requested" else "none" end),
      base: .target_branch,
      comments: [$notes[]? | { id: (.id | tostring), author: (.author.username // null), body: .body, createdAt: (.created_at // null) }],
      checkedAt: (now * 1000 | floor)
    }'
