// [SG-CRYPT] 機能の記号（資料はshogi/docs/note.md）
// (1) インポート — なし（Web Crypto API・CompressionStreamのみ使用）
// readingのjs/modules/crypto.jsの複製（本文と既読の合成・分離は除いた）。2026-12-02、brain #-261
// ノート（shogi/notes/<id>.enc）を、readingの本（book_data）と同じパスフレーズ・同じ形式で暗号化する。
// 照合用のkeycheck.jsonはbook_dataのものの写し（同じsaltなので同じ鍵になる）。
//   鍵 = PBKDF2-SHA256(パスフレーズ, salt, iterations) → AES-256-GCM
//   ファイル = "BKE1\n" + base64(IV12バイト + 暗号文 + タグ)。暗号化前にgzip圧縮
//   AAD = リポジトリ内の相対パス（例: "shogi/notes/nmx4iylut.enc"）

const MAGIC = 'BKE1\n';
const KEYCHECK_TEXT = 'book_data keycheck';

// ===== base64 =====

function bytesToBase64(bytes) {
    let binary = '';
    const CHUNK = 0x8000; // 大きな配列でfromCharCodeの引数上限を超えないよう分割する
    for (let i = 0; i < bytes.length; i += CHUNK) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(binary);
}

function base64ToBytes(b64) {
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
}

// ===== gzip =====

async function pipeThrough(bytes, stream) {
    const response = new Response(new Blob([bytes]).stream().pipeThrough(stream));
    return new Uint8Array(await response.arrayBuffer());
}

const gzip   = (bytes) => pipeThrough(bytes, new CompressionStream('gzip'));
const gunzip = (bytes) => pipeThrough(bytes, new DecompressionStream('gzip'));

// ===== 鍵 =====

/**
 * パスフレーズとkeycheck.jsonから鍵を導出し、照合用データで正しさを確かめる。
 * (2) インプット: passphrase, keycheck（keycheck.jsonをパースしたもの）
 * (3) メイン: PBKDF2で32バイト導出 → 照合用データを復号して一致を確認
 * (4) アウトプット: 鍵のbase64文字列（端末に保存する用）。パスフレーズが違えばError
 */
export async function deriveKeyBase64(passphrase, keycheck) {
    const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(passphrase), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
        { name: 'PBKDF2', hash: 'SHA-256', salt: base64ToBytes(keycheck.salt), iterations: keycheck.iterations },
        material, 256
    );
    const keyB64 = bytesToBase64(new Uint8Array(bits));
    let ok = false;
    try {
        const check = await decryptToBytes(await importKey(keyB64), keycheck.check, 'keycheck.json');
        ok = new TextDecoder().decode(check) === KEYCHECK_TEXT;
    } catch (error) {
        ok = false;
    }
    if (!ok) throw new Error('パスフレーズが違います');
    return keyB64;
}

// (2) インプット: 鍵のbase64  (3) メイン: AES-GCM鍵として取り込む（取り出し不可）  (4) アウトプット: CryptoKey
export function importKey(keyB64) {
    return crypto.subtle.importKey('raw', base64ToBytes(keyB64), 'AES-GCM', false, ['encrypt', 'decrypt']);
}

// ===== 暗号化・復号 =====

// (2) インプット: key, 暗号化ファイルの中身, aad  (3) メイン: base64→AES-GCM復号→gunzip  (4) アウトプット: Uint8Array
export async function decryptToBytes(key, text, aad) {
    if (!text.startsWith(MAGIC)) throw new Error(`暗号化ファイルの形式ではありません: ${aad}`);
    const raw = base64ToBytes(text.slice(MAGIC.length).trim());
    const plain = await crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: raw.subarray(0, 12), additionalData: new TextEncoder().encode(aad) },
        key, raw.subarray(12)
    );
    return gunzip(new Uint8Array(plain));
}

export async function decryptToText(key, text, aad) {
    return new TextDecoder().decode(await decryptToBytes(key, text, aad));
}

// (2) インプット: key, 平文の文字列, aad  (3) メイン: gzip→AES-GCM暗号化→base64  (4) アウトプット: 暗号化ファイルの中身
export async function encryptText(key, plainText, aad) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const body = await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(aad) },
        key, await gzip(new TextEncoder().encode(plainText))
    );
    const out = new Uint8Array(12 + body.byteLength);
    out.set(iv, 0);
    out.set(new Uint8Array(body), 12);
    return MAGIC + bytesToBase64(out) + '\n';
}

