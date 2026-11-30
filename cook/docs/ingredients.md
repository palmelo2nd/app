# [CK-ING] 食材の即席登録・統合

cookのCLAUDE.mdから切り出した機能別の資料（2026-12-01、brain #-223）。関係するコードの冒頭コメントにも同じ記号`[CK-ING]`がある。

### 食材の即席登録（2026-10-06追加）
料理タブで材料リストを編集する際、未登録の食材のために食材タブへ往復する手間を減らすため、材料リスト編集エリアに「＋ 食材を即席登録して追加」欄を設けた（`quickCreateIngredient`/`quickAddDishIngredient`）。
- 名称だけ入力してボタン（またはEnter）を押すと、`カテゴリ`等の属性は空のまま`ingredientData`に新規行を追加し、同時にその食材を材料リストの新しい行として即座に紐付ける。
- 属性未設定（`カテゴリ`が空）の食材は、食材タブの「カテゴリ未設定のみ表示」ボタン（`ingredientFilters.onlyUnset`）で後からまとめて見つけて整備できる。カテゴリのプルダウンを操作すると`onlyUnset`は自動的に解除される。
- 即席登録の入力欄には既存食材名のdatalist（`dish-quick-ingredient-options`、`populateMasterOptions`内で`populateDatalist`により都度更新）でサジェストを出す。重複登録の完全防止ではなく、入力中に既存食材の存在に気づく機会を増やすためのもの。

### 食材の統合（表記揺れ対策、2026-10-07追加）
即席登録を使うと「なす」「なすび」のような表記揺れ食材が生まれうるため、食材タブの編集フォーム最下部に統合機能を追加した（`mergeIngredientIntoTarget`）。
- 選択中の食材（統合元）を、プルダウンで選んだ別の食材（統合先）に統合する。`deleteIngredient`が参照を削除するのに対し、統合は全料理の材料リストの`食材ID`を統合先のIDへ**付け替えてから**統合元の食材行を削除する点が異なる。
- 統合先セレクト（`ingredient-merge-target`）は`populateIngredientMergeOptions`で選択中の食材自身を除いた一覧を都度作り直す（`renderIngredientTab`末尾で呼ぶため、一覧の描画・選択・保存のたびに自動で最新化される）。
