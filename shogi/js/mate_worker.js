// [SG-PROB] 機能の記号（資料はshogi/docs/problem.md）
// (1) インポート
import * as S from './modules/shogi.js?v=6';
import * as P from './modules/problem.js?v=6';
// 詰将棋の別解の判定（詰みの探索）を、画面とは別の働き手（Web Worker）で行う。探索中も画面が固まらないため。2026-12-27
// (2) インプット：{ id, type: 'check'|'defend', sfen, usi, budget }
// (4) アウトプット：{ id, result }（checkは P.checkAltMove の結果、defendは玉方の応手のUSI）
P.setTimeLimit(20000);
self.onmessage = (event) => {
    const { id, type, sfen, usi, budget } = event.data;
    const pos = S.parseSfen(sfen);
    const result = type === 'check' ? P.checkAltMove(pos, usi, budget) : P.longestDefense(pos, budget);
    self.postMessage({ id, result });
};
