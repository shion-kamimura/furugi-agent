# Furugi Agent

一点物の古着について、取り込んでから売れるまでの判断とデジタルな実行を、1点ごとの案件として持ち続けるエージェント。

段階1はチャットで進める。入力は写真付きの自然言語で、足りないことは会話で聞く。出力は判断と出品文の下書き。価格は段階1では必須にしない。公開と価格変更は承認制。

最初の書き込み先は BASE。店はこれから立て、それまでは公開写真と調べた相場で模擬案件を通す。想定する顧客は、BASE やメルカリShops などを少人数で運営する小規模な古着店。

決定記録は [docs/product-concept.md](docs/product-concept.md)。開発の進め方は [docs/development-workflow.md](docs/development-workflow.md)、AI エージェント向けの指示は [AGENTS.md](AGENTS.md)。

## 段階1（MVP）の動かし方

Node.js 22 以上。

```bash
npm install
```

```bash
cp .env.example .env   # LLM_PROVIDER / LLM_MODEL / ANTHROPIC_API_KEY を設定
```

```bash
node --env-file=.env --import tsx src/server.ts
```

`http://localhost:8787` を開き、「新しい案件」から写真と説明を送る。API キー無しで流れだけ確かめるときは `LLM_PROVIDER=mock`。

流れ: チャットで判断（候補・確信度・根拠）と「人が確かめること」が案件に記録され、BASE 向けの下書きができる → 画面で直す（差分が残り、次の提案に使われる）→「この版で確定」→「書き出しを承認」→「書き出す」（段階1は BASE 項目の JSON を `data/exports/` に書くだけ）→「保存して閉じる」で会話ごと `data/cases/` に保存。

```bash
npm run check   # 型検査、Lint と整形、未使用コード、テスト
npm run smoke   # サーバーを mock で起動し、HTTP で書き出しまで通す
```

### 構成

| パス | 役割 |
|------|------|
| `src/domain/case.ts` | 案件の型と保存形の検証 |
| `src/store/caseStore.ts` | 案件・写真・書き出しの保存（ファイル） |
| `src/approval/gate.ts` | 承認ゲート。承認レコードが無い公開・価格変更・在庫停止は実行できない |
| `src/tools/caseTools.ts` | エージェントが案件を更新するツール（MCP 形のスキーマ）。承認・公開のツールは持たせない |
| `src/tools/mall.ts` | モールへの書き出しの境界。段階3で BASE API 実装に差し替える |
| `src/llm/` | LLM の中立な境界と、Anthropic / mock の実装。`LLM_PROVIDER` で切り替え |
| `src/agent/session.ts` | 1チャット = 1案件の会話ループ |
| `src/app.ts`, `public/index.html` | HTTP API とチャット画面 |
