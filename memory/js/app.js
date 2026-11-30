// 2026-09-13：ES modules（import文）はURLごとにブラウザキャッシュされるため、更新後もブラウザが古い
// モジュールを使い続けてしまうことがある。全importに「?v=N」を付け、バージョンを上げるたびに
// 全モジュールが新しいURLとして再取得されるようにする（brain/stock/kanziアプリと同じ方式）。
// JS/CSSを編集した際は、index.htmlの<link>・<script>タグも含めて同じ新しい値に一括で書き換えること。
// 現在のバージョン: 3
import { loadToken, saveToken, loadCache, saveCache } from './modules/storage.js?v=3';
import { fetchFile, saveFile } from './modules/github.js?v=3';
import { parseMarkdown, stringifyMarkdown } from './modules/dataModel.js?v=3';
import { createInitialSrsState, applyResult, formatDateTime } from './modules/srs.js?v=3';
import { getDueItems, buildQuizQueue } from './modules/quiz.js?v=3';
import { buildStudyList } from './modules/study.js?v=3';
import { mergeMainData } from './modules/merge.js?v=3';
import { registerShellWorker, requestPersistentStorage } from './modules/shell.js?v=3';

const CURRENT_VERSION = new URL(import.meta.url).searchParams.get('v');
const versionBadgeEl = document.getElementById('app-version-badge');
if (versionBadgeEl && CURRENT_VERSION) versionBadgeEl.textContent = `v${CURRENT_VERSION}`;

const OWNER = 'palmelo2nd';
const REPO  = 'app_data';
const PATH  = 'memory/data.md';

// ===== グローバル状態 =====
let currentSha         = null;
let lastSyncedMarkdown = null;     // 最後にGitHubと一致していた内容（未読み込みならnull）。今の内容と違えば「未送信あり」
let currentMainData    = [];
let currentMasterData  = [];
let currentView        = 'quiz';   // 'quiz' | 'study' | 'add' | 'list'
let currentKubun       = '語彙';   // '語彙' | '数学記号' | '長文'
let quizQueue          = [];
let quizIndex          = 0;
let quizRevealed       = false;
let studyList          = [];
let studyIndex         = 0;
let studyRevealed      = false;

// ===== 起動時 =====
window.addEventListener('DOMContentLoaded', () => {
    // まず端末に残した内容を出す（圏外でもすぐ使えるように）。そのあとトークンがあればGitHubと合わせる
    const cache = loadCache();
    if (cache) {
        applyContent(cache.content, cache.sha);
        lastSyncedMarkdown = cache.base;
    }
    const saved = loadToken();
    if (saved) {
        document.getElementById('token-input').value = saved;
        loadFromGithub(saved, true);
    }
    updateSyncBadge();
    render();
    registerShellWorker(); // 圏外でもmemoryを開けるように、アプリ本体を端末に残す（sw.js、brain #-181）
});

// 電波が戻ったら、未送信の分を送る
window.addEventListener('online', () => {
    const token = loadToken();
    if (token && hasUnsent()) loadFromGithub(token, true);
});

document.getElementById('load-btn').addEventListener('click', () => {
    const token = document.getElementById('token-input').value.trim();
    if (!token) { alert('トークンを入力してください'); return; }
    loadFromGithub(token);
});

document.querySelectorAll('.main-nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        currentView = btn.dataset.view;
        if (currentView === 'study') rebuildStudyList();
        document.querySelectorAll('.main-nav-btn').forEach(b => b.classList.toggle('main-nav-btn--active', b === btn));
        render();
    });
});

document.querySelectorAll('.kubun-tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        currentKubun = btn.dataset.kubun;
        document.querySelectorAll('.kubun-tab-btn').forEach(b => b.classList.toggle('kubun-tab-btn--active', b === btn));
        document.getElementById('add-kubun').value = currentKubun;
        rebuildQuizQueue();
        rebuildStudyList();
        render();
    });
});

['study-random', 'study-reverse'].forEach(id => {
    document.getElementById(id).addEventListener('change', () => {
        rebuildStudyList();
        render();
    });
});

document.getElementById('add-submit-btn').addEventListener('click', onAddSubmit);

// ===== データ読み込み・保存 =====
// 圏外対策（2026-11-30、brain #-181）：変更はまず端末に残し、送れなかった分は「未送信」として持ち続ける。
// 最後にGitHubと一致していた内容（lastSyncedMarkdown）も端末に残し、読み込み・競合（409）のときは
// それを基準に3-wayマージ（merge.js）して送る。読み込み・保存は1つずつ順に行う（同じSHAで2回送って409にならないように）

const OFFLINE_UNSENT = 'オフライン（未送信あり。電波が戻ったら送ります）';

function setStatus(text) {
    document.getElementById('status-line').textContent = text;
}

function currentMarkdown() {
    return stringifyMarkdown(currentMainData, currentMasterData);
}

function hasUnsent() {
    return lastSyncedMarkdown !== null && currentMarkdown() !== lastSyncedMarkdown;
}

// 見出しの「未送信」の印（設定を開かなくても分かるように）
function updateSyncBadge() {
    const el = document.getElementById('sync-badge');
    if (el) el.hidden = !hasUnsent();
}

// 端末に今の内容を残す。未送信があるときは基準（lastSyncedMarkdown）も一緒に残す
function writeLocalCache() {
    const markdown = currentMarkdown();
    const base = (lastSyncedMarkdown !== null && markdown !== lastSyncedMarkdown) ? lastSyncedMarkdown : null;
    saveCache(markdown, currentSha, base);
    updateSyncBadge();
}

let syncQueue = Promise.resolve();
function runSync(task) {
    const run = syncQueue.then(task);
    syncQueue = run.catch(() => {});
    return run;
}

function loadFromGithub(token, silent = false) {
    saveToken(token);
    return runSync(() => loadFromGithubNow(token, silent));
}

async function loadFromGithubNow(token, silent) {
    setStatus('読み込み中...');
    let remote;
    try {
        remote = await fetchFile(token, OWNER, REPO, PATH);
    } catch (error) {
        console.error(error);
        if (lastSyncedMarkdown !== null || currentMainData.length > 0) {
            setStatus(hasUnsent() ? OFFLINE_UNSENT : 'オフライン（端末の内容を表示中）');
        } else {
            setStatus('読み込み失敗');
            if (!silent) alert(`読み込みに失敗しました: ${error.message}`);
        }
        return;
    }

    if (hasUnsent()) {
        // 未送信が残っている → GitHubの今の内容とマージしてから送る（未送信を捨てない）
        const conflicts = mergeInto(remote.content, remote.sha);
        rebuildQuizQueue();
        rebuildStudyList();
        render();
        await pushNow(token, conflicts);
        return;
    }

    if (remote.content !== currentMarkdown()) {
        applyContent(remote.content, remote.sha);
        render();
    }
    currentSha = remote.sha;
    lastSyncedMarkdown = remote.content;
    writeLocalCache();
    setStatus('読み込み完了');
}

// GitHubの内容を、基準（lastSyncedMarkdown）・今の内容と3-wayマージして今の内容にし、GitHubの内容を新しい基準にする。
// 戻り値：同じカードを両方で変えていて自動でまとめた件数
function mergeInto(remoteContent, remoteSha) {
    const { mainData: baseMain } = parseMarkdown(lastSyncedMarkdown ?? '');
    const { mainData: remoteMain, masterData: remoteMaster } = parseMarkdown(remoteContent);
    const { merged, conflicts } = mergeMainData(baseMain, currentMainData, remoteMain);
    currentMainData = merged;
    currentMasterData = remoteMaster; // masterData（種別の一覧）はアプリから変えないので、GitHubの方を採る
    currentSha = remoteSha;
    lastSyncedMarkdown = remoteContent;
    writeLocalCache();
    return conflicts;
}

function applyContent(content, sha) {
    const { mainData, masterData } = parseMarkdown(content);
    currentMainData   = mainData;
    currentMasterData = masterData;
    currentSha        = sha;
    rebuildQuizQueue();
    rebuildStudyList();
}

// 回答・追加のたびに呼ぶ。端末に残してから送る
function saveToGithub() {
    writeLocalCache();
    requestPersistentStorage(); // 端末に残した未送信をブラウザが消さないように（brain #-181）
    const token = document.getElementById('token-input').value.trim() || loadToken();
    if (!token) { setStatus('未送信（トークン未設定、端末にだけ保存）'); return Promise.resolve(); }
    return runSync(() => (lastSyncedMarkdown === null ? loadFromGithubNow(token, true) : pushNow(token, 0)));
}

// 今の内容をGitHubへ送る。409・422（ほかの端末が先に保存）なら、GitHubの今の内容とマージして送り直す
async function pushNow(token, mergedConflicts) {
    let conflicts = mergedConflicts;
    for (let attempt = 0; attempt < 3; attempt++) {
        if (!hasUnsent()) { setStatus('保存完了'); return; }
        const markdown = currentMarkdown();
        setStatus('保存中...');
        try {
            const { newSha } = await saveFile(token, OWNER, REPO, PATH, markdown, currentSha);
            currentSha = newSha;
            lastSyncedMarkdown = markdown;
            writeLocalCache(); // 送っている間に回答した分は、未送信として残る（次の回で送る）
            setStatus(conflicts > 0 ? `保存完了（ほかの端末と同じカードを${conflicts}件まとめました）` : '保存完了');
            return;
        } catch (error) {
            console.error(error);
            if (error.status !== 409 && error.status !== 422) { setStatus(OFFLINE_UNSENT); return; }
            try {
                const remote = await fetchFile(token, OWNER, REPO, PATH);
                conflicts += mergeInto(remote.content, remote.sha);
                refreshQueuesKeepingPlace();
            } catch (fetchError) {
                console.error(fetchError);
                setStatus(OFFLINE_UNSENT);
                return;
            }
        }
    }
    setStatus('未送信あり（ほかの端末と保存が重なりました。「読み込み」で送り直してください）');
}

// マージで中身が変わったとき、クイズ・勉強の並びはそのままにしてカードの中身だけ新しくする（回答中の画面が飛ばないように）
function refreshQueuesKeepingPlace() {
    const byId = new Map(currentMainData.map(r => [String(r['ID']), r]));
    quizQueue = quizQueue.map(item => byId.get(String(item['ID'])) || item);
    studyList = studyList.map(item => byId.get(String(item['ID'])) || item);
    if (currentView === 'list') renderListView();
}

// ===== クイズ =====

function rebuildQuizQueue() {
    const due = getDueItems(currentMainData, currentKubun);
    quizQueue = buildQuizQueue(due);
    quizIndex = 0;
    quizRevealed = false;
}

function renderQuizView() {
    const remainingEl = document.getElementById('quiz-remaining');
    const bodyEl = document.getElementById('quiz-body');

    if (quizIndex >= quizQueue.length) {
        remainingEl.textContent = '';
        bodyEl.innerHTML = '<div class="quiz-empty">今は復習の必要な項目はありません。<br>「追加」タブからカードを増やしてみてください。</div>';
        return;
    }

    const item = quizQueue[quizIndex];
    remainingEl.textContent = `残り ${quizQueue.length - quizIndex} 件`;

    if (!quizRevealed) {
        bodyEl.innerHTML = `
            <div class="quiz-card">${escapeHtml(item['表面'] || '')}</div>
            <div class="quiz-actions">
                <button type="button" class="quiz-btn quiz-btn-reveal" id="quiz-reveal-btn">答えを見る</button>
            </div>
        `;
        document.getElementById('quiz-reveal-btn').addEventListener('click', () => {
            quizRevealed = true;
            renderQuizView();
        });
    } else {
        bodyEl.innerHTML = `
            <div class="quiz-card">${escapeHtml(item['表面'] || '')}</div>
            <div class="quiz-card quiz-card--back">${escapeHtml(item['裏面'] || '')}</div>
            ${item['出典'] ? `<div class="quiz-source">出典: ${escapeHtml(item['出典'])}</div>` : ''}
            <div class="quiz-actions">
                <button type="button" class="quiz-btn quiz-btn-forgot" id="quiz-forgot-btn">間違えた</button>
                <button type="button" class="quiz-btn quiz-btn-know" id="quiz-know-btn">覚えた</button>
            </div>
        `;
        document.getElementById('quiz-know-btn').addEventListener('click', () => onAnswer(item, true));
        document.getElementById('quiz-forgot-btn').addEventListener('click', () => onAnswer(item, false));
    }
}

function onAnswer(item, isCorrect) {
    const idx = currentMainData.findIndex(r => String(r['ID']) === String(item['ID']));
    if (idx !== -1) {
        currentMainData[idx] = applyResult(currentMainData[idx], isCorrect);
    }
    quizIndex += 1;
    quizRevealed = false;
    renderQuizView();
    saveToGithub();
}

// ===== 勉強（表と裏を順に見るだけ。箱番号・学習履歴は変えない） =====

function rebuildStudyList() {
    const random = document.getElementById('study-random').checked;
    studyList = buildStudyList(currentMainData, currentKubun, random);
    studyIndex = 0;
    studyRevealed = false;
}

function renderStudyView() {
    const remainingEl = document.getElementById('study-remaining');
    const bodyEl = document.getElementById('study-body');

    if (studyList.length === 0) {
        remainingEl.textContent = '';
        bodyEl.innerHTML = '<div class="quiz-empty">この種別のカードはまだありません。</div>';
        return;
    }
    if (studyIndex >= studyList.length) {
        remainingEl.textContent = '';
        bodyEl.innerHTML = `
            <div class="quiz-empty">${studyList.length} 枚を見終わりました。</div>
            <div class="quiz-actions">
                <button type="button" class="quiz-btn quiz-btn-reveal" id="study-restart-btn">もう一度</button>
            </div>
        `;
        document.getElementById('study-restart-btn').addEventListener('click', () => {
            rebuildStudyList();
            renderStudyView();
        });
        return;
    }

    const item = studyList[studyIndex];
    const reverse = document.getElementById('study-reverse').checked;
    const first  = reverse ? item['裏面'] : item['表面'];
    const second = reverse ? item['表面'] : item['裏面'];
    const firstClass  = reverse ? 'quiz-card quiz-card--back' : 'quiz-card';
    const secondClass = reverse ? 'quiz-card' : 'quiz-card quiz-card--back';
    remainingEl.textContent = `${studyIndex + 1} / ${studyList.length}`;

    const prevBtn = `<button type="button" class="quiz-btn study-btn-prev" id="study-prev-btn"${studyIndex === 0 ? ' disabled' : ''}>前へ</button>`;
    if (!studyRevealed) {
        bodyEl.innerHTML = `
            <div class="${firstClass}">${escapeHtml(first || '')}</div>
            <div class="quiz-actions">
                ${prevBtn}
                <button type="button" class="quiz-btn quiz-btn-reveal" id="study-reveal-btn">めくる</button>
            </div>
        `;
        document.getElementById('study-reveal-btn').addEventListener('click', () => {
            studyRevealed = true;
            renderStudyView();
        });
    } else {
        bodyEl.innerHTML = `
            <div class="${firstClass}">${escapeHtml(first || '')}</div>
            <div class="${secondClass}">${escapeHtml(second || '')}</div>
            ${item['出典'] ? `<div class="quiz-source">出典: ${escapeHtml(item['出典'])}</div>` : ''}
            <div class="quiz-actions">
                ${prevBtn}
                <button type="button" class="quiz-btn quiz-btn-reveal" id="study-next-btn">次へ</button>
            </div>
        `;
        document.getElementById('study-next-btn').addEventListener('click', () => {
            studyIndex += 1;
            studyRevealed = false;
            renderStudyView();
        });
    }
    document.getElementById('study-prev-btn').addEventListener('click', () => {
        if (studyIndex === 0) return;
        studyIndex -= 1;
        studyRevealed = false;
        renderStudyView();
    });
}

// ===== 追加 =====

function onAddSubmit() {
    const kubun  = document.getElementById('add-kubun').value;
    const front  = document.getElementById('add-front').value.trim();
    const back   = document.getElementById('add-back').value.trim();
    const tag    = document.getElementById('add-tag').value.trim();
    const source = document.getElementById('add-source').value.trim();

    if (!front || !back) { alert('表面・裏面は必須です'); return; }

    const maxId = currentMainData.reduce((max, r) => Math.max(max, Number(r['ID']) || 0), 0);
    const now = formatDateTime();

    const newItem = {
        ID: String(maxId + 1),
        種別: kubun,
        表面: front,
        裏面: back,
        タグ: tag,
        出典: source,
        作成日時: now,
        更新日時: now,
        ...createInitialSrsState()
    };

    currentMainData.push(newItem);

    document.getElementById('add-front').value = '';
    document.getElementById('add-back').value = '';
    document.getElementById('add-tag').value = '';
    document.getElementById('add-source').value = '';

    if (kubun === currentKubun) { rebuildQuizQueue(); rebuildStudyList(); }
    render();
    saveToGithub();
}

// ===== 一覧 =====

function renderListView() {
    const tbody = document.getElementById('list-tbody');
    const rows = currentMainData.filter(r => r['種別'] === currentKubun);

    tbody.innerHTML = rows.map(r => `
        <tr>
            <td>${escapeHtml(r['表面'] || '')}</td>
            <td>${escapeHtml(r['裏面'] || '')}</td>
            <td>${r['箱番号'] ?? ''}</td>
            <td>${r['正解回数'] ?? 0}</td>
            <td>${r['不正解回数'] ?? 0}</td>
            <td>${escapeHtml(r['次回復習日'] || '')}</td>
        </tr>
    `).join('') || '<tr><td colspan="6" class="status-line">まだカードがありません</td></tr>';
}

// ===== 共通描画 =====

function render() {
    document.getElementById('view-quiz').style.display = currentView === 'quiz' ? '' : 'none';
    document.getElementById('view-study').style.display = currentView === 'study' ? '' : 'none';
    document.getElementById('view-add').style.display  = currentView === 'add'  ? '' : 'none';
    document.getElementById('view-list').style.display = currentView === 'list' ? '' : 'none';

    if (currentView === 'quiz') renderQuizView();
    if (currentView === 'study') renderStudyView();
    if (currentView === 'list') renderListView();
}

function escapeHtml(text) {
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}
