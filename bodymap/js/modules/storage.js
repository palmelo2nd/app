// [BM-DATA] 端末内の保存（localStorage）。キーはすべて bodymap_ で始める（2026-12-10、brain #-446）

const TOKEN_KEY = 'bodymap_pat_token';
const CACHE_KEY = 'bodymap_cache_menu2';   // 2＝筋肉の名前で書く形（2026-12-10、v2）。前の形の写しは使わない
const LAYER_KEY = 'bodymap_layer';
const SEX_KEY = 'bodymap_sex';   // 臓器の図の性別

function safeGet(key) { try { return localStorage.getItem(key); } catch { return null; } }
function safeSet(key, value) { try { localStorage.setItem(key, value); } catch (error) { console.warn('端末への保存に失敗しました', key, error); } }

// トークンはIndexが書き込む。無ければ日記のトークンを使う（hobbyと同じ）
export function loadToken() { return safeGet(TOKEN_KEY) || safeGet('diary_pat_token'); }
export function saveToken(token) { safeSet(TOKEN_KEY, token); }

export function loadCache() { return safeGet(CACHE_KEY); }   // 前回のmenu.json（圏外のとき）
export function saveCache(content) { safeSet(CACHE_KEY, content); }

export function loadLayer() { return safeGet(LAYER_KEY); }
export function saveLayer(layer) { safeSet(LAYER_KEY, layer); }
export function loadSex() { return safeGet(SEX_KEY); }
export function saveSex(sex) { safeSet(SEX_KEY, sex); }
