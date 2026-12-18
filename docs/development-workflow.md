# 開発ルール

個人運用を前提に、GitHub Flow と Conventional Commits を使う。AI エージェントも同じルールに従う。

## 流れ

1. Issue で目的、変更範囲、完了条件（チェックリスト）を決める。テンプレートは [.github/ISSUE_TEMPLATE](../.github/ISSUE_TEMPLATE/)。
2. main から作業ブランチを切る。原則 1 Issue につき 1 ブランチ。
3. 検証できる小さな単位で実装し、`npm run check` を通してコミットする。
4. PR を作る。[PR テンプレート](../.github/PULL_REQUEST_TEMPLATE.md) の見出しをすべて残し、関連 Issue を `Closes #番号` で指定する。
5. 差分をセルフレビューし、CI が通ったことを確かめる。
6. マージは人間が決める。Squash Merge し、作業ブランチを消す。

## ブランチ

形式は `<type>/<issue番号>-<英語のケバブケース>`。例: `feat/4-case-resume`。

クラウドセッションなど、ブランチ名があらかじめ割り当てられている場合はその名前を使う。

## コミットと PR タイトル

[Conventional Commits 1.0.0](https://www.conventionalcommits.org/ja/v1.0.0/) に従う。形式は `<type>(<scope>): <日本語の変更概要>`。scope は任意で英語。

種別: feat、fix、docs、refactor、test、chore、ci、build、perf、style、revert。

変更は論理的な単位に分け、無関係な変更を混ぜない。PR タイトルは Squash Merge のコミット件名になるので、同じ形式にする。

## GitHub 設定の目標

main への直接 push を禁止し PR を必須にする、承認人数 0、Squash Merge のみ、マージ後のブランチ自動削除、CI の各ジョブ（tsc、biome、knip、vitest、smoke、npm-audit、gitleaks、lychee、actionlint、semantic-pull-request、codeql）を必須チェックにする。これらはリポジトリ設定で人間が行う。設定による強制と文書上のルールは区別する。
