set -eu
repo="$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME"
url=$(gh pr list --repo "$repo" --head "$PECORE_JOB_BRANCH" --state open --json url --jq '.[0].url // empty')
[ -n "$url" ] || exit 0
gh pr edit "$url" --repo "$repo" --base "$PECORE_JOB_TARGET" >/dev/null
