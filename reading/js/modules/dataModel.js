// [RD-BOOK] 機能の記号（資料はreading/CLAUDE.mdの機能の索引。2026-12-01、brain #-223）
// (1) インポート — なし

/**
 * Front Matter（JSON）をパースする（books.md・本ごとのファイル共通）。
 * (2) インプット: markdown
 * (3) メイン: 最初の「---」〜次の「---」間のJSONをパース
 * (4) アウトプット: { data: object, tail: string }（tailは2つ目の「---」以降の全文。書き戻し時に使う）
 */
export function parseFrontMatter(markdown) {
    const match = markdown.match(/^---\n([\s\S]*?)\n---/);
    if (!match) return { data: {}, tail: '' };
    return {
        data: JSON.parse(match[1]),
        tail: markdown.slice(match[0].length),
    };
}

/**
 * 本ごとのファイル（chapterData・pageData）をMarkdown文字列に組み立て直す（保存用）。
 * (2) インプット: chapterData, pageData, tail（元ファイルの2つ目の「---」以降の文字列）
 * (3) メイン: JSON化してFront Matterに戻す
 * (4) アウトプット: string
 */
export function stringifyBookFile(chapterData, pageData, tail) {
    const front = JSON.stringify({ chapterData, pageData }, null, 2);
    return '---\n' + front + '\n---' + tail;
}

/**
 * 章（ジャンプ用アンカー）を開始順序順に返す。
 * (2) インプット: chapterData
 * (3) メイン: 開始順序の昇順ソート
 * (4) アウトプット: Array
 */
export function getSortedChapters(chapterData) {
    return [...(chapterData || [])].sort((a, b) => (a['開始順序'] || 0) - (b['開始順序'] || 0));
}

/**
 * ページをページ送り用に順序順で返す。
 * (2) インプット: pageData
 * (3) メイン: 順序の昇順ソート
 * (4) アウトプット: Array
 */
export function getSortedPages(pageData) {
    return [...(pageData || [])].sort((a, b) => (a['順序'] || 0) - (b['順序'] || 0));
}

/**
 * 全体・章ごとの既読進捗を計算する。
 * (2) インプット: chapterData, pageData
 * (3) メイン: 章は開始順序〜次に大きい開始順序未満の範囲で（同じ開始順序の章は範囲を共有）ページ数・既読数を集計。全体は全ページで集計
 * (4) アウトプット: { overall: {total, read}, chapters: [{chapter, total, read}] }
 */
export function computeProgress(chapterData, pageData) {
    const pages = getSortedPages(pageData);
    const chapters = getSortedChapters(chapterData);

    const overall = {
        total: pages.length,
        read: pages.filter(p => p['既読']).length,
    };

    const chapterStats = chapters.map((chapter, idx) => {
        const start = chapter['開始順序'] || 0;
        // 次の章は「開始順序がこの章より大きい最初の章」。同じページから始まる章（テーマ記事の月の目次で、
        // 10月と11月の記事が同じページにあるときなど）は、その範囲を共有する（brain #-493。
        // 隣の章をそのまま使うと範囲が0ページになり、読み終えても青くならなかった）
        const next = chapters.slice(idx + 1).find(c => (c['開始順序'] || 0) > start);
        const nextStart = next ? (next['開始順序'] || Infinity) : Infinity;
        const pagesInChapter = pages.filter(p => (p['順序'] || 0) >= start && (p['順序'] || 0) < nextStart);
        return {
            chapter,
            total: pagesInChapter.length,
            read: pagesInChapter.filter(p => p['既読']).length,
        };
    });

    return { overall, chapters: chapterStats };
}
