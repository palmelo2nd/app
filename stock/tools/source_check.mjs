// [ST-SOURCES] 機能の記号（資料はstock/docs/sources.md）
// 情報源タブと同じ判定（js/modules/sourceStatus.jsのbuildSourceRows）を、手元のstock_dataの複製に当てて、
// 自動で取るデータ（市場）のうち「古い」「失敗あり」の行だけを1行ずつ出す。秘書の朝の点検
// （myself/.claude/skills/morning-weather/auto/git_check.py）が呼ぶ（2026-12-29、brain #-695）。
// 手で登録する記録（保有・売買・配当）は出さない。判定の日数はアプリと共有するので、ここには書かない。
// 使い方: node source_check.mjs [--repo <stock_dataの場所>] [--today YYYY-MM-DD]
// 出力: 1行1件の「<データ>：<状態>（最後に取れた日時：…／中身）」。何も無ければ空

// ===== 1. インポート =====
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSourceRows, SOURCE_STATE_LABEL } from '../js/modules/sourceStatus.js';
import { parseCsv } from '../js/modules/csv.js';

// ===== 2. インプット =====
const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const repo = opt('--repo') || join(here, '..', '..', '..', 'data', 'stock_data');
const today = opt('--today') || new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10); // 日本時間の今日

const read = path => { try { return readFileSync(join(repo, 'stock', path), 'utf8'); } catch { return null; } };
const json = path => { const t = read(path); try { return t ? JSON.parse(t) : null; } catch { return null; } };
const csv = path => { const t = read(path); return t ? parseCsv(t) : null; };

// ===== 3. メイン機能 =====
// ファイル名はjs/app.jsの〜_PATHと同じ
const rows = buildSourceRows({
    bulk: json('bulk_update_status.json'), edinet: json('edinet_status.json'),
    freshness: json('freshness_report.json'), validation: json('validation_report.json'),
    forecasts: csv('div_forecasts.csv'), delistingSchedule: csv('delisting_schedule.csv'),
    yutai: csv('yutai.csv'), yutaiNews: csv('yutai_news.csv'), nikkei: csv('nikkei225.csv'),
    holdings: null, gains: null, dividendHistory: null,
}, today);

// ===== 4. アウトプット =====
const out = rows
    .filter(r => r.group === '市場' && (r.state === 'old' || r.state === 'error'))
    .map(r => `${r.item}：${SOURCE_STATE_LABEL[r.state]}（最後に取れた日時：${r.last || '－'}${r.detail ? `／${r.detail}` : ''}）`);
if (out.length) process.stdout.write(out.join('\n') + '\n');
