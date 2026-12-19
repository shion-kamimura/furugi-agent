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

## GitHub 設定

設定はファイルで管理し、管理者権限のある `gh` で手元から適用する。クラウドセッションの AI エージェントからはリポジトリ設定を書き換えられない。

```bash
scripts/apply-github-settings.sh
```

- マージは Squash Merge のみ。コミット件名は PR タイトル、本文は PR の説明。マージ後に作業ブランチを自動で消す。
- main には [ルールセット](../.github/rulesets/main.json) を適用する。PR を必須にし（承認人数 0）、CI の全ジョブを必須チェックにし、線形履歴にし、force push と削除を禁止する。バイパスできる人は置かない。
- ジョブを足す・名前を変えるときは、ルールセットの必須チェックも同じ PR で直し、スクリプトで適用し直す。ずれるとテスト（`test/repo-settings.test.ts`）が落ちる。
