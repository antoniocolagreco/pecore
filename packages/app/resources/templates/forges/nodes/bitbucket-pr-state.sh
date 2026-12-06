set -eu
export GIT_ASKPASS=/bin/false GCM_INTERACTIVE=never GIT_TERMINAL_PROMPT=0
repo="$PECORE_PROJECT_REPO_OWNER/$PECORE_PROJECT_REPO_NAME"
branch="$PECORE_JOB_BRANCH"
api="https://api.bitbucket.org/2.0/repositories/$repo"

credentials=$(printf 'protocol=https\nhost=bitbucket.org\n\n' | GIT_TERMINAL_PROMPT=0 GCM_INTERACTIVE=never GIT_ASKPASS=/bin/false git credential fill 2>/dev/null) || exit 1
user=$(printf '%s\n' "$credentials" | sed -n 's/^username=//p')
password=$(printf '%s\n' "$credentials" | sed -n 's/^password=//p')
[ -n "$user" ] && [ -n "$password" ] || exit 1
config=$(mktemp "${TMPDIR:-/tmp}/pecore-bitbucket.XXXXXX")
chmod 600 "$config"
trap 'rm -f "$config"' EXIT
escape() {
  printf '%s' "$1" | sed 's/\\/\\\\/g; s/"/\\"/g'
}
write_basic() {
  printf 'user = "%s:%s"\n' "$(escape "$user")" "$(escape "$password")" > "$config"
}
write_bearer() {
  printf 'header = "Authorization: Bearer %s"\n' "$(escape "$password")" > "$config"
}
request() {
  method=$1
  path=$2
  write_basic
  if response=$(curl -sS -f -K "$config" -X "$method" "$api$path" 2>/dev/null); then
    printf '%s\n' "$response"
    return 0
  fi
  write_bearer
  curl -sS -f -K "$config" -X "$method" "$api$path"
}

query=$(printf 'source.branch.name="%s"' "$branch" | jq -sRr @uri)
pull_requests=$(request GET "/pullrequests?state=OPEN&state=MERGED&state=DECLINED&state=SUPERSEDED&pagelen=50&q=$query") || exit 1
id=$(printf '%s\n' "$pull_requests" | jq -r --arg branch "$branch" '[.values[]? | select(.source.branch.name == $branch)] | sort_by(.created_on // "") | last | .id // empty')
[ -n "$id" ] || exit 0
pr=$(request GET "/pullrequests/$id") || exit 1
checks=$(request GET "/pullrequests/$id/mergeability/checks" 2>/dev/null) || checks='{"values":[]}'
comments=$(request GET "/pullrequests/$id/comments?pagelen=100" 2>/dev/null) || comments='{"values":[]}'
jq -cn --argjson pr "$pr" --argjson checks "$checks" --argjson comments "$comments" '{
  url: $pr.links.html.href,
  state: (if $pr.state == "MERGED" then "merged" elif ($pr.state == "DECLINED" or $pr.state == "SUPERSEDED") then "closed" else "open" end),
  draft: (if ($pr.draft // false) then "draft" else "ready" end),
  mergeable: (
    if $pr.state != "OPEN" then "unknown"
    else ([$checks.values[]? | select(.type == "git_mergeability_check")][0] // null) as $git
      | if $git == null then "unknown"
        elif ($git.status == "FAILED" and ($git.reason == "conflicts" or $git.reason == "merge_impossible")) then "conflicting"
        elif $git.status == "PASSED" then "clean"
        else "unknown" end
    end
  ),
  review: (
    if ([$pr.participants[]? | select(.state == "changes_requested")] | length) > 0 then "changes_requested"
    elif ([$pr.participants[]? | select(.state == "approved")] | length) > 0 then "approved"
    else "none" end
  ),
  base: $pr.destination.branch.name,
  comments: [$comments.values[]? | select(.deleted != true) | {
    id: (.id | tostring),
    author: (.user.display_name // .user.nickname // null),
    body: (.content.raw // ""),
    createdAt: (.created_on // null)
  }],
  checkedAt: (now * 1000 | floor)
}'
