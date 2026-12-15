// [IX-MAP] 全体マップの絵（2026-12-14、brain #-505。方針は office/works/261214_オフィスを全体マップに広げる.md）
// 1枚の地図にオフィスのビル・家・ふるさと（家と裏の庭）を並べる。masterが使う。絵はSVGの簡単な図形で自作する（外部の素材は使わない）。
// (1) インポート — なし
// (2) インプット: areas = [{ key: 'office'|'home'|'parents', enabled: 押せるか }]
// (4) アウトプット — SVGの文字列。押せる建物は <g class="map-area" data-area="<key>" role="link" tabindex="0">

const W = 360, H = 230, GROUND = 168;

function office(x) {   // 4階建てのビル
    const wins = [];
    for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
        wins.push(`<rect x="${x + 12 + c * 22}" y="${62 + r * 22}" width="14" height="12" rx="1" fill="#cfe3f5"/>`);
    }
    return `<rect x="${x}" y="50" width="88" height="${GROUND - 50}" rx="3" fill="#7d8ca3"/>
      <rect x="${x - 4}" y="44" width="96" height="10" rx="2" fill="#5c6b82"/>
      ${wins.join('')}
      <rect x="${x + 34}" y="${GROUND - 22}" width="20" height="22" fill="#3c4a5e"/>
      <rect x="${x + 22}" y="30" width="44" height="14" rx="3" fill="#1a2744"/>
      <text x="${x + 44}" y="41" text-anchor="middle" font-size="10" fill="#fff" font-weight="bold">OFFICE</text>`;
}

function house(x, roof, wall) {   // 三角屋根の家
    return `<polygon points="${x - 6},${GROUND - 52} ${x + 40},${GROUND - 88} ${x + 86},${GROUND - 52}" fill="${roof}"/>
      <rect x="${x}" y="${GROUND - 54}" width="80" height="54" fill="${wall}"/>
      <rect x="${x + 10}" y="${GROUND - 42}" width="18" height="16" fill="#cfe3f5" stroke="#fff" stroke-width="2"/>
      <rect x="${x + 52}" y="${GROUND - 42}" width="18" height="16" fill="#cfe3f5" stroke="#fff" stroke-width="2"/>
      <rect x="${x + 32}" y="${GROUND - 26}" width="16" height="26" fill="#8d5a3b"/>`;
}

function garden(x) {   // ふるさとの裏の庭：木と生け垣と花
    return `<rect x="${x - 4}" y="${GROUND - 14}" width="104" height="10" rx="4" fill="#5f9a4a"/>
      <rect x="${x + 76}" y="${GROUND - 46}" width="6" height="34" fill="#7a5233"/>
      <circle cx="${x + 79}" cy="${GROUND - 54}" r="16" fill="#4e8a3e"/>
      <circle cx="${x + 70}" cy="${GROUND - 46}" r="10" fill="#5f9a4a"/>
      <circle cx="${x + 8}" cy="${GROUND - 18}" r="3" fill="#e57373"/><circle cx="${x + 18}" cy="${GROUND - 19}" r="3" fill="#fff176"/>`;
}

const LABEL = { office: 'オフィス', home: '家', parents: 'ふるさと' };

function area(key, enabled, inner, cx) {
    const attrs = enabled ? ` class="map-area" data-area="${key}" role="link" tabindex="0" aria-label="${LABEL[key]}を開く"` : ' class="map-area map-area-off"';
    return `<g${attrs}>${inner}
      <rect x="${cx - 30}" y="${GROUND + 10}" width="60" height="22" rx="11" fill="${enabled ? '#1a2744' : '#9aa3b2'}"/>
      <text x="${cx}" y="${GROUND + 25}" text-anchor="middle" font-size="12" fill="#fff" font-weight="bold">${LABEL[key]}</text></g>`;
}

export function mapSvg(areas) {
    const on = key => !!(areas.find(a => a.key === key) || {}).enabled;
    return `<svg class="world-map" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="全体マップ（オフィス・家・ふるさと）">
      <rect width="${W}" height="${GROUND}" fill="#dceefb"/>
      <circle cx="320" cy="30" r="14" fill="#ffe082"/>
      <rect y="${GROUND}" width="${W}" height="${H - GROUND}" fill="#a5d6a7"/>
      <rect y="${GROUND + 36}" width="${W}" height="14" fill="#cfd8dc"/>
      ${area('office', on('office'), office(14), 58)}
      ${area('home', on('home'), house(132, '#e57373', '#fff3e0'), 172)}
      ${area('parents', on('parents'), garden(244) + house(240, '#6d8f5a', '#f5f0e1'), 290)}
    </svg>`;
}
