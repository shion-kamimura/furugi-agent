#!/usr/bin/env bash
# GitHub のリポジトリ設定を docs/development-workflow.md の内容に合わせる。
# 管理者権限のある gh で、手元から実行する（クラウドセッションからは設定を書き換えられない）。
# 何度実行しても同じ状態になる。
set -euo pipefail

repo="${1:-$(gh repo view --json nameWithOwner --jq .nameWithOwner)}"
ruleset_file="$(dirname "$0")/../.github/rulesets/main.json"
ruleset_name="$(node -p "require(process.argv[1]).name" "$(realpath "$ruleset_file")")"

echo "== $repo: マージは Squash のみ、マージ後にブランチを消す"
gh api -X PATCH "repos/$repo" \
  -F allow_squash_merge=true -F allow_merge_commit=false -F allow_rebase_merge=false \
  -F delete_branch_on_merge=true \
  -f squash_merge_commit_title=PR_TITLE -f squash_merge_commit_message=PR_BODY \
  --jq '{allow_squash_merge, allow_merge_commit, allow_rebase_merge, delete_branch_on_merge}'

echo "== $repo: ルールセット「$ruleset_name」を $ruleset_file に合わせる"
existing_id="$(gh api "repos/$repo/rulesets" --jq ".[] | select(.name == \"$ruleset_name\") | .id")"
if [[ -n "$existing_id" ]]; then
  gh api -X PUT "repos/$repo/rulesets/$existing_id" --input "$ruleset_file" --jq '{id, name, enforcement}'
else
  gh api -X POST "repos/$repo/rulesets" --input "$ruleset_file" --jq '{id, name, enforcement}'
fi
