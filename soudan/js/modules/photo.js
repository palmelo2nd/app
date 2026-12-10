// [SD-PHOTO] 写真を縮める（長い辺1,600px・JPEG）。kakeiboのreceipt.jsのshrinkImageと同系統で、こちらは色を残す
// (1) インポート — なし。2026-12-10、brain #-443
const LONG_SIDE = 1600, QUALITY = 0.75;

/** (4) アウトプット: { base64, blob } */
export async function shrink(file) {
    const url = URL.createObjectURL(file);
    try {
        const img = await new Promise((resolve, reject) => {
            const im = new Image();
            im.onload = () => resolve(im);
            im.onerror = () => reject(new Error('写真を読めませんでした'));
            im.src = url;
        });
        const scale = Math.min(1, LONG_SIDE / Math.max(img.naturalWidth, img.naturalHeight));
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(img.naturalWidth * scale);
        canvas.height = Math.round(img.naturalHeight * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const base64 = canvas.toDataURL('image/jpeg', QUALITY).split(',')[1];
        return { base64, blob: new Blob([Uint8Array.from(atob(base64), c => c.charCodeAt(0))], { type: 'image/jpeg' }) };
    } finally {
        URL.revokeObjectURL(url);
    }
}
