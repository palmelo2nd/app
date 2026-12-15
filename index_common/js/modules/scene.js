// [IX-SCENE] 家エリア・ふるさとエリアの絵（2026-12-14、brain #-506。方針は office/works/261214_オフィスを全体マップに広げる.md）
// 家（index_fam）＝家の中に女の人1人と子ども1人。ふるさと（index_save）＝家と裏の庭に大人2人と猫1匹。
// 人物はofficeアプリの立っている人（office/js/app.js の standingPerson）と同じ描き方（足・胴・顔・髪）。動きは小さな揺れだけ。
// 絵はSVGの簡単な図形で自作する（外部の素材は使わない）。
// (1) インポート — なし
// (4) アウトプット — sceneSvg(area) がSVGの文字列を返す（area：'home'｜'parents'。それ以外は空文字）

const W = 360, H = 230;
const SKIN = '#f5d0b0';

// 立っている人。floorY＝足元、s＝大きさ（子どもは小さく）、hair＝髪の色、long＝長い髪、delay＝揺れのずれ（秒）
function person(px, floorY, { color, hair = '#3e2c23', long = false, s = 1, delay = 0 }) {
    const y = v => floorY - v * s;
    const r = 9 * s;
    const hy = y(52);
    const longHair = long ? `<rect x="${px - r - 1}" y="${hy - 2}" width="${2 * r + 2}" height="${16 * s}" rx="${5 * s}" fill="${hair}"/>` : '';
    return `<g class="scene-sway" style="animation-delay:${delay}s">
      <rect x="${px - 7 * s}" y="${y(18)}" width="${5 * s}" height="${18 * s}" rx="2" fill="#3b4252"/>
      <rect x="${px + 2 * s}" y="${y(18)}" width="${5 * s}" height="${18 * s}" rx="2" fill="#3b4252"/>
      ${longHair}
      <rect x="${px - 10 * s}" y="${y(44)}" width="${20 * s}" height="${28 * s}" rx="${7 * s}" fill="${color}"/>
      <circle cx="${px}" cy="${hy}" r="${r}" fill="${SKIN}"/>
      <path d="M${px - r} ${hy - 2} a${r} ${r} 0 0 1 ${2 * r} 0 q${-r} ${-5 * s} ${-2 * r} 0z" fill="${hair}"/>
    </g>`;
}

// 座っている猫（右向き）
function cat(x, floorY) {
    return `<g class="scene-cat">
      <ellipse cx="${x}" cy="${floorY - 9}" rx="13" ry="9" fill="#e0a050"/>
      <circle cx="${x + 12}" cy="${floorY - 20}" r="7" fill="#e0a050"/>
      <polygon points="${x + 7},${floorY - 25} ${x + 9},${floorY - 33} ${x + 13},${floorY - 26}" fill="#e0a050"/>
      <polygon points="${x + 13},${floorY - 26} ${x + 18},${floorY - 32} ${x + 18},${floorY - 23}" fill="#e0a050"/>
      <circle cx="${x + 14}" cy="${floorY - 21}" r="1.2" fill="#333"/>
      <path class="scene-tail" d="M${x - 12} ${floorY - 8} q-12 -4 -8 -18" stroke="#e0a050" stroke-width="4" fill="none" stroke-linecap="round"/>
    </g>`;
}

// 家：部屋の中（壁・床・窓・ソファ・テーブル）と、女の人1人・子ども1人
function homeScene() {
    const floor = 190;
    return `<rect width="${W}" height="${floor}" fill="#fff3e0"/>
      <rect y="${floor}" width="${W}" height="${H - floor}" fill="#d7b98e"/>
      <rect x="0" y="0" width="${W}" height="14" fill="#e57373"/>
      <rect x="40" y="40" width="80" height="60" rx="3" fill="#cfe3f5" stroke="#fff" stroke-width="4"/>
      <line x1="80" y1="40" x2="80" y2="100" stroke="#fff" stroke-width="3"/>
      <circle cx="104" cy="56" r="7" fill="#ffe082"/>
      <rect x="250" y="42" width="56" height="40" rx="3" fill="#fffaf0" stroke="#bfa58a" stroke-width="3"/>
      <circle cx="268" cy="62" r="8" fill="#e57373"/><circle cx="290" cy="60" r="10" fill="#81c784"/>
      <rect x="28" y="${floor - 40}" width="110" height="30" rx="8" fill="#7986cb"/>
      <rect x="22" y="${floor - 52}" width="122" height="18" rx="8" fill="#5c6bc0"/>
      <rect x="30" y="${floor - 10}" width="6" height="10" fill="#5d4037"/><rect x="130" y="${floor - 10}" width="6" height="10" fill="#5d4037"/>
      <rect x="230" y="${floor - 38}" width="90" height="8" rx="2" fill="#a1887f"/>
      <rect x="238" y="${floor - 30}" width="6" height="30" fill="#8d6e63"/><rect x="306" y="${floor - 30}" width="6" height="30" fill="#8d6e63"/>
      <rect x="262" y="${floor - 48}" width="14" height="10" rx="2" fill="#fff"/>
      ${person(184, floor, { color: '#ec8fa6', long: true, delay: 0 })}
      ${person(214, floor, { color: '#ffb74d', s: 0.68, delay: 0.6 })}`;
}

// ふるさと：左に家（外から見た家）、右に裏の庭（木・生け垣・花・畑）と、大人2人・猫1匹
function parentsScene() {
    const ground = 182;
    const flowers = [[214, '#e57373'], [228, '#fff176'], [242, '#ba68c8'], [256, '#e57373'], [270, '#fff176']]
        .map(([x, c]) => `<rect x="${x - 1}" y="${ground - 16}" width="2" height="12" fill="#4e8a3e"/><circle cx="${x}" cy="${ground - 18}" r="4" fill="${c}"/>`).join('');
    return `<rect width="${W}" height="${ground}" fill="#dceefb"/>
      <circle cx="320" cy="30" r="14" fill="#ffe082"/>
      <rect y="${ground}" width="${W}" height="${H - ground}" fill="#a5d6a7"/>
      <polygon points="14,${ground - 92} 92,${ground - 146} 170,${ground - 92}" fill="#6d8f5a"/>
      <rect x="22" y="${ground - 94}" width="140" height="94" fill="#f5f0e1"/>
      <rect x="38" y="${ground - 76}" width="34" height="28" fill="#cfe3f5" stroke="#fff" stroke-width="3"/>
      <rect x="112" y="${ground - 76}" width="34" height="28" fill="#cfe3f5" stroke="#fff" stroke-width="3"/>
      <rect x="80" y="${ground - 44}" width="24" height="44" fill="#8d5a3b"/>
      <rect x="180" y="${ground - 12}" width="176" height="10" rx="4" fill="#5f9a4a"/>
      <rect x="318" y="${ground - 66}" width="8" height="54" fill="#7a5233"/>
      <circle cx="322" cy="${ground - 78}" r="24" fill="#4e8a3e"/>
      <circle cx="306" cy="${ground - 64}" r="14" fill="#5f9a4a"/>
      ${flowers}
      ${person(128, ground + 6, { color: '#8fa9c9', hair: '#b0b0b0', delay: 0 })}
      ${person(292, ground + 6, { color: '#c99b8f', hair: '#9e9e9e', long: true, delay: 0.8 })}
      ${cat(184, ground + 8)}`;
}

const SCENES = {
    home: { label: '家の中に女の人と子ども', draw: homeScene },
    parents: { label: 'ふるさとの家と裏の庭に大人2人と猫', draw: parentsScene },
};

export function sceneSvg(area) {
    const scene = SCENES[area];
    if (!scene) return '';
    return `<svg class="area-scene" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${scene.label}">${scene.draw()}</svg>`;
}
