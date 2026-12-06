set -eu
repo="$PECORE_PROJECT_REPO_URL"
requests=$(glab mr list -R "$repo" --source-branch "$PECORE_JOB_BRANCH" --all --output json)
iid=$(printf '%s\n' "$requests" | jq -r '[.[] | select(.state == "opened")][0].iid // empty')
[ -n "$iid" ] || exit 0
glab mr update "$iid" -R "$repo" --target-branch "$PECORE_JOB_TARGET" >/dev/null
