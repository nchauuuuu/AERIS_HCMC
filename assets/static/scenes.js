/* AERIS — các cảnh TP.HCM minh họa (vector, tự vẽ), đổi màu theo buổi trong ngày.
 * window.AERIS_SCENES.render(sceneKey, daypart) -> chuỗi SVG.
 */
(function () {
  'use strict';
  const W = 1600, H = 900, GROUND = 700;

  const PAL = {
    morning: { sky: ['#5f93d3', '#f2a98a', '#ffdcab'], sun: '#ffe2a8', sunY: 400, sunX: 300, far: '#a9b2c6', mid: '#76839d', near: '#46516b',
      water: ['#9db3cc', '#6f86a3'], accent: '#c86a4c', glass: '#93a8c4', window: null, cloud: 'rgba(255,236,222,.7)', haze: 'rgba(255,214,180,.18)' },
    noon: { sky: ['#3f8fd6', '#8cc4ef', '#d9eefa'], sun: '#fffbe8', sunY: 150, sunX: 1250, far: '#b9c9d8', mid: '#7d93a9', near: '#4b6176',
      water: ['#5d9ac7', '#3c6f99'], accent: '#b5523b', glass: '#8fb3d3', window: null, cloud: 'rgba(255,255,255,.85)', haze: 'rgba(235,245,252,.25)' },
    afternoon: { sky: ['#4f5c9e', '#e58e6f', '#ffc77d'], sun: '#ffb25e', sunY: 520, sunX: 1330, far: '#9a8aa6', mid: '#6a587b', near: '#3a2d4c',
      water: ['#b88779', '#6d5266'], accent: '#a3463a', glass: '#c99a8a', window: '#ffd27a', cloud: 'rgba(255,214,180,.55)', haze: 'rgba(255,190,140,.25)' },
    night: { sky: ['#050d1f', '#0d2547', '#1c3a66'], sun: '#f2eed6', sunY: 120, sunX: 1460, far: '#16304f', mid: '#0f2440', near: '#09172b',
      water: ['#0d2340', '#06101f'], accent: '#3a2430', glass: '#16304f', window: '#ffd36b', cloud: null, haze: 'rgba(40,80,140,.18)' },
  };

  // số ngẫu nhiên có hạt giống để cảnh luôn giống nhau giữa các lần vẽ
  function rng(seed) { let s = seed >>> 0; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); }

  function defs(p, id) {
    return `<defs>
      <linearGradient id="sky${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${p.sky[0]}"/><stop offset=".62" stop-color="${p.sky[1]}"/><stop offset="1" stop-color="${p.sky[2]}"/></linearGradient>
      <linearGradient id="water${id}" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="${p.water[0]}"/><stop offset="1" stop-color="${p.water[1]}"/></linearGradient>
      <radialGradient id="glow${id}"><stop offset="0" stop-color="${p.sun}" stop-opacity=".75"/><stop offset="1" stop-color="${p.sun}" stop-opacity="0"/></radialGradient>
      <clipPath id="above${id}"><rect x="0" y="0" width="${W}" height="${GROUND}"/></clipPath>
      <clipPath id="below${id}"><rect x="0" y="${GROUND}" width="${W}" height="${H - GROUND}"/></clipPath>
    </defs>`;
  }

  function sky(p, id, daypart, r) {
    let s = `<rect width="${W}" height="${H}" fill="url(#sky${id})"/>`;
    s += `<circle cx="${p.sunX}" cy="${p.sunY}" r="210" fill="url(#glow${id})"/>`;
    s += `<circle cx="${p.sunX}" cy="${p.sunY}" r="${daypart === 'night' ? 34 : 46}" fill="${p.sun}"/>`;
    if (daypart === 'night') {
      s += `<circle cx="${p.sunX + 14}" cy="${p.sunY - 8}" r="30" fill="${p.sky[0]}" opacity=".9"/>`;
      for (let i = 0; i < 90; i++) {
        const x = r() * W, y = r() * 430, a = 0.35 + r() * 0.6, rad = r() < 0.12 ? 1.8 : 1.1;
        s += `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${rad}" fill="#fff" opacity="${a.toFixed(2)}"/>`;
      }
    }
    if (p.cloud) {
      for (let i = 0; i < 5; i++) {
        const x = 120 + r() * 1360, y = 90 + r() * 230, w = 140 + r() * 180;
        s += `<g fill="${p.cloud}"><ellipse cx="${x}" cy="${y}" rx="${w}" ry="${w * 0.16}"/><ellipse cx="${x - w * 0.3}" cy="${y - 14}" rx="${w * 0.45}" ry="${w * 0.17}"/><ellipse cx="${x + w * 0.25}" cy="${y - 20}" rx="${w * 0.38}" ry="${w * 0.2}"/></g>`;
      }
    }
    return s;
  }

  // dãy nhà cao tầng chung chung ở xa
  function farSkyline(p, r, baseH = 240) {
    let s = `<g fill="${p.far}">`;
    let x = -20;
    while (x < W) {
      const w = 40 + r() * 70, h = baseH * (0.45 + r() * 0.9);
      s += `<rect x="${x.toFixed(0)}" y="${(GROUND - h).toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}"/>`;
      if (r() < 0.25) s += `<rect x="${(x + w / 2 - 2).toFixed(0)}" y="${(GROUND - h - 30).toFixed(0)}" width="4" height="30"/>`;
      x += w + r() * 14;
    }
    return s + '</g>';
  }

  function windows(p, r, x, y, w, h, density = 0.35) {
    if (!p.window) return '';
    let s = `<g fill="${p.window}">`;
    for (let yy = y + 14; yy < h + y - 10; yy += 16) {
      for (let xx = x + 8; xx < x + w - 10; xx += 13) {
        if (r() < density) s += `<rect x="${xx.toFixed(0)}" y="${yy.toFixed(0)}" width="6" height="8" opacity="${(0.55 + r() * 0.45).toFixed(2)}"/>`;
      }
    }
    return s + '</g>';
  }

  function midTowers(p, r, ranges) {
    let s = '';
    for (const [x0, x1, hmin, hmax] of ranges) {
      let x = x0;
      while (x < x1) {
        const w = 60 + r() * 60, h = hmin + r() * (hmax - hmin);
        s += `<rect x="${x.toFixed(0)}" y="${(GROUND - h).toFixed(0)}" width="${w.toFixed(0)}" height="${h.toFixed(0)}" fill="${p.mid}"/>`;
        s += windows(p, r, x, GROUND - h, w, h, 0.3);
        x += w + 6 + r() * 20;
      }
    }
    return s;
  }

  function trees(p, r, x0, x1, y = GROUND, size = 34) {
    let s = `<g fill="${p.near}">`;
    for (let x = x0; x < x1; x += size * (0.9 + r() * 0.6)) {
      const rr = size * (0.7 + r() * 0.5);
      s += `<circle cx="${x.toFixed(0)}" cy="${(y - rr * 0.9).toFixed(0)}" r="${rr.toFixed(0)}"/>`;
      s += `<rect x="${(x - 3).toFixed(0)}" y="${(y - rr * 0.4).toFixed(0)}" width="6" height="${(rr * 0.4).toFixed(0)}"/>`;
    }
    return s + '</g>';
  }

  function water(p, id, r, reflect) {
    let s = `<rect x="0" y="${GROUND}" width="${W}" height="${H - GROUND}" fill="url(#water${id})"/>`;
    s += `<g clip-path="url(#below${id})" opacity=".28"><g transform="translate(0 ${GROUND * 2}) scale(1 -1)">${reflect}</g></g>`;
    s += `<g stroke="#ffffff" stroke-linecap="round" opacity=".22">`;
    for (let i = 0; i < 28; i++) {
      const x = r() * W, y = GROUND + 20 + r() * 170, w = 30 + r() * 120;
      s += `<line x1="${x.toFixed(0)}" y1="${y.toFixed(0)}" x2="${(x + w).toFixed(0)}" y2="${y.toFixed(0)}" stroke-width="${(1 + r() * 2).toFixed(1)}"/>`;
    }
    s += `</g><rect x="0" y="${GROUND - 4}" width="${W}" height="8" fill="${p.near}"/>`;
    return s;
  }

  /* ---------- Cảnh 1: Trung tâm Quận 1 (Bitexco, Landmark 81) ---------- */
  function sceneQ1(p, r) {
    let s = farSkyline(p, r, 260);
    s += midTowers(p, r, [[0, 470, 120, 300], [690, 1020, 140, 330], [1290, 1600, 110, 280]]);
    // Bitexco: thân thon, mặt cong, sàn trực thăng nhô ra
    s += `<path d="M520 ${GROUND} L522 330 Q526 240 556 176 L576 150 Q606 222 616 330 L622 ${GROUND} Z" fill="${p.glass}"/>`;
    s += `<path d="M570 ${GROUND} L576 150 Q606 222 616 330 L622 ${GROUND} Z" fill="${p.mid}" opacity=".55"/>`;
    s += `<ellipse cx="630" cy="300" rx="52" ry="9" fill="${p.mid}"/><rect x="606" y="300" width="20" height="14" fill="${p.mid}"/>`;
    s += `<rect x="573" y="120" width="5" height="34" fill="${p.mid}"/>`;
    if (p.window) s += `<g stroke="${p.window}" stroke-width="2" opacity=".55">${Array.from({ length: 24 }, (_, i) => `<line x1="526" y1="${360 + i * 14}" x2="616" y2="${360 + i * 14}"/>`).join('')}</g>`;
    // Landmark 81: các khối ghép bậc thang, đỉnh nhọn
    const lx = 1090;
    const cols = [[0, 36, 250], [36, 34, 150], [70, 40, 70], [110, 34, 130], [144, 36, 230]];
    for (const [dx, w, top] of cols) {
      s += `<rect x="${lx + dx}" y="${top}" width="${w}" height="${GROUND - top}" fill="${p.glass}"/>`;
      s += `<rect x="${lx + dx + w - 7}" y="${top}" width="7" height="${GROUND - top}" fill="${p.mid}" opacity=".5"/>`;
    }
    s += `<path d="M${lx + 70} 70 L${lx + 90} 22 L${lx + 110} 70 Z" fill="${p.glass}"/><rect x="${lx + 88}" y="0" width="4" height="26" fill="${p.mid}"/>`;
    if (p.window) s += windows(p, r, lx, 90, 180, GROUND - 100, 0.42);
    s += trees(p, r, 0, W, GROUND, 26);
    return s;
  }

  /* ---------- Cảnh 2: Cầu Ba Son ---------- */
  function sceneBaSon(p, r) {
    let s = farSkyline(p, r, 200);
    s += midTowers(p, r, [[0, 380, 90, 220], [1180, 1600, 100, 260]]);
    const deck = 610, px = 930;
    // trụ tháp hình cánh buồm nghiêng
    s += `<path d="M${px - 26} ${deck + 40} L${px - 70} 130 Q${px - 60} 112 ${px - 40} 118 L${px + 22} ${deck + 40} Z" fill="${p.near}"/>`;
    // dây văng
    let cables = `<g stroke="${p.near}" stroke-width="2.2" opacity=".85">`;
    for (let i = 0; i < 11; i++) {
      const ty = 150 + i * 34, tx = px - 62 + i * 3.6;
      cables += `<line x1="${tx}" y1="${ty}" x2="${180 + i * 62}" y2="${deck}"/>`;
      cables += `<line x1="${tx}" y1="${ty}" x2="${1500 - i * 50}" y2="${deck}"/>`;
    }
    s += cables + '</g>';
    // mặt cầu và trụ đỡ
    s += `<path d="M0 ${deck + 18} Q800 ${deck - 18} 1600 ${deck + 18} L1600 ${deck + 34} Q800 ${deck - 2} 0 ${deck + 34} Z" fill="${p.near}"/>`;
    for (const x of [260, 560, 1280]) s += `<rect x="${x}" y="${deck + 20}" width="22" height="${GROUND - deck - 20}" fill="${p.near}"/>`;
    if (p.window) s += `<g fill="${p.window}">${Array.from({ length: 30 }, (_, i) => `<circle cx="${30 + i * 53}" cy="${deck + 8 - Math.sin((i / 29) * Math.PI) * 16}" r="3"/>`).join('')}</g>`;
    return s;
  }

  /* ---------- Cảnh 3: Nhà thờ Đức Bà ---------- */
  function sceneCathedral(p, r, daypart) {
    let s = farSkyline(p, r, 180);
    s += midTowers(p, r, [[0, 260, 80, 200], [1340, 1600, 80, 220]]);
    const brick = daypart === 'night' ? '#2a1c26' : p.accent, dark = p.near;
    const cx = 800;
    // thân giữa và mái
    s += `<rect x="${cx - 120}" y="430" width="240" height="${GROUND - 430}" fill="${brick}"/>`;
    s += `<path d="M${cx - 130} 432 L${cx} 360 L${cx + 130} 432 Z" fill="${brick}"/>`;
    s += `<circle cx="${cx}" cy="480" r="30" fill="${dark}" opacity=".7"/><circle cx="${cx}" cy="480" r="18" fill="${p.window || p.sky[2]}" opacity="${p.window ? 0.9 : 0.35}"/>`;
    // hai tháp chuông và chóp nhọn
    for (const tx of [cx - 190, cx + 120]) {
      s += `<rect x="${tx}" y="300" width="70" height="${GROUND - 300}" fill="${brick}"/>`;
      s += `<rect x="${tx + 22}" y="330" width="26" height="46" rx="13" fill="${dark}" opacity=".75"/>`;
      s += `<rect x="${tx + 22}" y="420" width="26" height="40" rx="13" fill="${dark}" opacity=".6"/>`;
      s += `<rect x="${tx - 6}" y="292" width="82" height="12" fill="${brick}"/>`;
      s += `<path d="M${tx + 2} 292 L${tx + 35} 150 L${tx + 68} 292 Z" fill="${p.glass}"/>`;
      s += `<rect x="${tx + 33}" y="112" width="4" height="40" fill="${dark}"/><rect x="${tx + 24}" y="124" width="22" height="4" fill="${dark}"/>`;
      if (p.window) s += `<rect x="${tx + 24}" y="334" width="22" height="38" rx="11" fill="${p.window}" opacity=".85"/>`;
    }
    // cửa vòm
    for (const dx of [-60, 0, 60]) s += `<path d="M${cx + dx - 18} ${GROUND} L${cx + dx - 18} 640 Q${cx + dx} 610 ${cx + dx + 18} 640 L${cx + dx + 18} ${GROUND} Z" fill="${dark}" opacity=".8"/>`;
    s += trees(p, r, 0, cx - 210, GROUND, 46) + trees(p, r, cx + 210, W, GROUND, 46);
    return s;
  }

  /* ---------- Cảnh 4: Chợ Bến Thành ---------- */
  function sceneBenThanh(p, r, daypart) {
    let s = farSkyline(p, r, 300);
    s += midTowers(p, r, [[0, 420, 160, 360], [1180, 1600, 150, 380]]);
    const wall = daypart === 'night' ? '#1b2a40' : '#e6d6b8', roof = daypart === 'night' ? '#0f1c30' : '#8a5a44', dark = p.near;
    const cx = 800;
    // dãy nhà chợ mái dốc
    s += `<rect x="${cx - 380}" y="560" width="760" height="${GROUND - 560}" fill="${wall}"/>`;
    s += `<path d="M${cx - 400} 566 L${cx - 340} 520 L${cx + 340} 520 L${cx + 400} 566 Z" fill="${roof}"/>`;
    for (let i = 0; i < 12; i++) {
      const x = cx - 350 + i * 62;
      if (Math.abs(x + 18 - cx) < 70) continue;
      s += `<rect x="${x}" y="590" width="36" height="46" rx="18" fill="${p.window || dark}" opacity="${p.window ? 0.85 : 0.35}"/>`;
    }
    // tháp đồng hồ
    s += `<rect x="${cx - 48}" y="400" width="96" height="${GROUND - 400}" fill="${wall}"/>`;
    s += `<path d="M${cx - 60} 404 L${cx} 340 L${cx + 60} 404 Z" fill="${roof}"/><rect x="${cx - 3}" y="312" width="6" height="30" fill="${roof}"/>`;
    s += `<circle cx="${cx}" cy="450" r="26" fill="#fbf6ea" stroke="${dark}" stroke-width="4"/>`;
    s += `<line x1="${cx}" y1="450" x2="${cx}" y2="432" stroke="${dark}" stroke-width="3"/><line x1="${cx}" y1="450" x2="${cx + 13}" y2="456" stroke="${dark}" stroke-width="3"/>`;
    s += `<path d="M${cx - 26} ${GROUND} L${cx - 26} 640 Q${cx} 608 ${cx + 26} 640 L${cx + 26} ${GROUND} Z" fill="${dark}" opacity=".85"/>`;
    // đường và xe máy
    let bikes = `<g fill="${dark}">`;
    for (let i = 0; i < 14; i++) {
      const x = 60 + i * 112 + r() * 30, y = GROUND + 34 + (i % 2) * 34;
      bikes += `<rect x="${x}" y="${y - 12}" width="30" height="8" rx="4"/><circle cx="${x + 4}" cy="${y}" r="6"/><circle cx="${x + 26}" cy="${y}" r="6"/><circle cx="${x + 15}" cy="${y - 20}" r="6"/>`;
      if (p.window) bikes += `<circle cx="${x + 32}" cy="${y - 8}" r="3" fill="${p.window}"/>`;
    }
    s += trees(p, r, 0, cx - 410, GROUND, 40) + trees(p, r, cx + 410, W, GROUND, 40);
    return { body: s, road: bikes + '</g>' };
  }

  const SCENES = {
    q1: { title: 'Trung tâm Quận 1', note: 'Tòa Bitexco và Landmark 81 bên sông Sài Gòn' },
    bason: { title: 'Cầu Ba Son', note: 'Cây cầu dây văng nối Quận 1 và Thủ Thiêm' },
    ducba: { title: 'Nhà thờ Đức Bà', note: 'Công trình biểu tượng giữa trung tâm thành phố' },
    benthanh: { title: 'Chợ Bến Thành', note: 'Tháp đồng hồ và dòng xe buổi sớm' },
  };

  let uid = 0;
  function render(key, daypart) {
    const p = PAL[daypart] || PAL.noon;
    const id = `s${++uid}`;
    const r = rng(key.length * 7919 + 17);
    const rs = rng(key.length * 131 + key.charCodeAt(0) * 7);
    let body, road = '';
    if (key === 'q1') body = sceneQ1(p, r);
    else if (key === 'bason') body = sceneBaSon(p, r);
    else if (key === 'ducba') body = sceneCathedral(p, r, daypart);
    else { const b = sceneBenThanh(p, r, daypart); body = b.body; road = b.road; }
    const ground = key === 'benthanh'
      ? `<rect x="0" y="${GROUND}" width="${W}" height="${H - GROUND}" fill="${daypart === 'night' ? '#0b1626' : '#6f7682'}"/><g stroke="${daypart === 'night' ? '#f6d27a' : '#f4f1e8'}" stroke-width="4" stroke-dasharray="40 30" opacity=".6"><line x1="0" y1="${GROUND + 52}" x2="${W}" y2="${GROUND + 52}"/></g>${road}`
      : water(p, id, rng(99), body);
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" preserveAspectRatio="xMidYMax slice" role="img" aria-label="${SCENES[key].title}">${defs(p, id)}${sky(p, id, daypart, rs)}<g clip-path="url(#above${id})">${body}</g><rect width="${W}" height="${GROUND}" fill="${p.haze}"/>${ground}</svg>`;
  }

  window.AERIS_SCENES = Object.freeze({ render, list: Object.keys(SCENES), info: SCENES });
})();
