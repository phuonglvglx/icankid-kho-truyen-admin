// Sinh các hình minh họa cartoon (SVG) cho dữ liệu mẫu.
// Chạy: node scripts/generate-illustrations.mjs  →  public/illustrations/*.svg
// Hình vẽ bằng code, không dùng AI hay asset có bản quyền.
import { mkdirSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const OUT = fileURLToPath(new URL('../public/illustrations/', import.meta.url))
mkdirSync(OUT, { recursive: true })

const INK = '#4a3b47'
const o = (w = 4) => `stroke="${INK}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"`

/** Bộ sinh số giả ngẫu nhiên có seed để kết quả luôn giống nhau. */
function rng(seed) {
  let s = seed
  return () => (s = (s * 16807) % 2147483647) / 2147483647
}

const face = ({ x = 0, y = 0, gap = 26, eye = 10, smile = 18, mouthY = 14, cheek = true } = {}) => `
<g transform="translate(${x} ${y})">
  <circle cx="${-gap}" cy="0" r="${eye}" fill="${INK}"/><circle cx="${gap}" cy="0" r="${eye}" fill="${INK}"/>
  <circle cx="${-gap + 3}" cy="-3" r="${eye * 0.35}" fill="#fff"/><circle cx="${gap + 3}" cy="-3" r="${eye * 0.35}" fill="#fff"/>
  ${cheek ? `<ellipse cx="${-gap - 18}" cy="${mouthY + 2}" rx="12" ry="8" fill="#ff9e8f" opacity=".55"/><ellipse cx="${gap + 18}" cy="${mouthY + 2}" rx="12" ry="8" fill="#ff9e8f" opacity=".55"/>` : ''}
  ${smile ? `<path d="M ${-smile / 2} ${mouthY} Q 0 ${mouthY + smile * 0.8} ${smile / 2} ${mouthY}" fill="none" ${o(3.5)}/>` : ''}
</g>`

// ───────────── Nhân vật (gốc tọa độ = giữa hai chân, hướng nhìn sang phải) ─────────────
const characters = {
  rabbit: () => `
    <ellipse cx="-30" cy="-250" rx="22" ry="62" transform="rotate(-8 -30 -250)" fill="#fff" ${o()}/>
    <ellipse cx="-30" cy="-248" rx="11" ry="40" transform="rotate(-8 -30 -248)" fill="#ffc9d0"/>
    <ellipse cx="30" cy="-250" rx="22" ry="62" transform="rotate(10 30 -250)" fill="#fff" ${o()}/>
    <ellipse cx="30" cy="-248" rx="11" ry="40" transform="rotate(10 30 -248)" fill="#ffc9d0"/>
    <circle cx="-68" cy="-50" r="20" fill="#fff" ${o()}/>
    <ellipse cx="0" cy="-80" rx="72" ry="78" fill="#fff" ${o()}/>
    <ellipse cx="0" cy="-70" rx="40" ry="50" fill="#ffe9ec"/>
    <ellipse cx="-36" cy="-6" rx="30" ry="14" fill="#fff" ${o()}/>
    <ellipse cx="36" cy="-6" rx="30" ry="14" fill="#fff" ${o()}/>
    <circle cx="0" cy="-185" r="64" fill="#fff" ${o()}/>
    ${face({ y: -195, gap: 28, mouthY: 24 })}
    <ellipse cx="0" cy="-182" rx="8" ry="5.5" fill="#ff8fa3"/>`,

  turtle: () => `
    <path d="M -118 -60 L -152 -50 L -118 -40 Z" fill="#a6dfae" ${o()}/>
    ${[-85, -40, 40, 85].map((x) => `<ellipse cx="${x}" cy="-14" rx="26" ry="18" fill="#a6dfae" ${o()}/>`).join('')}
    <ellipse cx="95" cy="-75" rx="34" ry="30" fill="#a6dfae" ${o()}/>
    <ellipse cx="120" cy="-92" rx="46" ry="42" fill="#a6dfae" ${o()}/>
    <path d="M -125 -35 Q -125 -205 0 -205 Q 125 -205 125 -35 Z" fill="#7cc48c" ${o()}/>
    <ellipse cx="-58" cy="-100" rx="30" ry="24" fill="#98d6a4"/>
    <ellipse cx="0" cy="-150" rx="34" ry="26" fill="#98d6a4"/>
    <ellipse cx="58" cy="-100" rx="30" ry="24" fill="#98d6a4"/>
    <ellipse cx="0" cy="-85" rx="32" ry="22" fill="#98d6a4"/>
    <rect x="-130" y="-44" width="260" height="20" rx="10" fill="#f0dca4" ${o()}/>
    ${face({ x: 124, y: -100, gap: 20, eye: 8, smile: 14, mouthY: 12 })}`,

  elephant: () => `
    <rect x="-72" y="-62" width="54" height="60" rx="22" fill="#bcd0ea" ${o()}/>
    <rect x="18" y="-62" width="54" height="60" rx="22" fill="#bcd0ea" ${o()}/>
    <ellipse cx="0" cy="-115" rx="98" ry="85" fill="#bcd0ea" ${o()}/>
    <circle cx="-88" cy="-182" r="52" fill="#a9c1e2" ${o()}/><circle cx="-88" cy="-182" r="31" fill="#ffc9d0"/>
    <circle cx="88" cy="-182" r="52" fill="#a9c1e2" ${o()}/><circle cx="88" cy="-182" r="31" fill="#ffc9d0"/>
    <circle cx="0" cy="-185" r="64" fill="#bcd0ea" ${o()}/>
    <path d="M 0 -165 Q 4 -112 -38 -94" fill="none" stroke="${INK}" stroke-width="44" stroke-linecap="round"/>
    <path d="M 0 -165 Q 4 -112 -38 -94" fill="none" stroke="#bcd0ea" stroke-width="36" stroke-linecap="round"/>
    ${face({ y: -205, gap: 30, smile: 0 })}`,

  cat: () => `
    <path d="M 50 -62 Q 125 -70 112 -142" fill="none" stroke="${INK}" stroke-width="22" stroke-linecap="round"/>
    <path d="M 50 -62 Q 125 -70 112 -142" fill="none" stroke="#ffcf9e" stroke-width="15" stroke-linecap="round"/>
    <rect x="-96" y="-165" width="60" height="90" rx="14" fill="#d6c6f0" ${o()}/>
    <rect x="-62" y="-170" width="124" height="132" rx="50" fill="#fff" ${o()}/>
    <rect x="-60" y="-114" width="120" height="16" fill="#ffb4a2"/>
    <ellipse cx="-30" cy="-30" rx="24" ry="22" fill="#fff" ${o()}/><ellipse cx="30" cy="-30" rx="24" ry="22" fill="#fff" ${o()}/>
    <ellipse cx="-30" cy="-8" rx="30" ry="14" fill="#ffb4a2" ${o()}/><ellipse cx="30" cy="-8" rx="30" ry="14" fill="#ffb4a2" ${o()}/>
    <ellipse cx="-74" cy="-108" rx="19" ry="33" transform="rotate(18 -74 -108)" fill="#fff" ${o()}/>
    <ellipse cx="80" cy="-136" rx="19" ry="33" transform="rotate(-38 80 -136)" fill="#fff" ${o()}/>
    <path d="M -52 -232 L -64 -288 L -16 -252 Z" fill="#ffcf9e" ${o()}/>
    <path d="M 52 -232 L 64 -288 L 16 -252 Z" fill="#ffcf9e" ${o()}/>
    <ellipse cx="0" cy="-152" rx="50" ry="12" fill="#d6c6f0" ${o()}/>
    <circle cx="0" cy="-205" r="58" fill="#ffcf9e" ${o()}/>
    ${face({ y: -210, gap: 25, mouthY: 22, smile: 16 })}
    <ellipse cx="0" cy="-196" rx="7" ry="5" fill="#ff8fa3"/>
    <path d="M 40 -194 L 74 -198 M 40 -186 L 74 -184 M -40 -194 L -74 -198 M -40 -186 L -74 -184" stroke="${INK}" stroke-width="2.5" stroke-linecap="round"/>
    <circle cx="0" cy="-205" r="76" fill="#a9d8f5" fill-opacity=".32" ${o()}/>
    <path d="M -56 -242 Q -42 -266 -16 -272" fill="none" stroke="#fff" stroke-width="8" stroke-linecap="round" opacity=".85"/>`,

  girl: () => `
    <circle cx="0" cy="-195" r="66" fill="#6b4a3a" ${o()}/>
    <circle cx="-74" cy="-172" r="22" fill="#6b4a3a" ${o()}/><circle cx="74" cy="-172" r="22" fill="#6b4a3a" ${o()}/>
    <rect x="-30" y="-42" width="18" height="36" fill="#ffe0c7" ${o()}/><rect x="12" y="-42" width="18" height="36" fill="#ffe0c7" ${o()}/>
    <ellipse cx="-21" cy="-6" rx="24" ry="10" fill="#a9d8f5" ${o()}/><ellipse cx="21" cy="-6" rx="24" ry="10" fill="#a9d8f5" ${o()}/>
    <ellipse cx="-66" cy="-104" rx="14" ry="32" transform="rotate(15 -66 -104)" fill="#ffe0c7" ${o()}/>
    <ellipse cx="68" cy="-120" rx="14" ry="32" transform="rotate(-35 68 -120)" fill="#ffe0c7" ${o()}/>
    <path d="M -48 -140 Q -48 -150 -38 -150 L 38 -150 Q 48 -150 48 -140 L 86 -38 Q 0 -20 -86 -38 Z" fill="#ffb4a2" ${o()}/>
    <circle cx="-28" cy="-78" r="6" fill="#fff" opacity=".85"/><circle cx="18" cy="-100" r="6" fill="#fff" opacity=".85"/><circle cx="34" cy="-62" r="6" fill="#fff" opacity=".85"/><circle cx="-10" cy="-52" r="6" fill="#fff" opacity=".85"/>
    <circle cx="0" cy="-190" r="56" fill="#ffe0c7" ${o()}/>
    <path d="M -56 -195 Q -52 -252 0 -252 Q 52 -252 56 -195 Q 30 -216 0 -210 Q -30 -216 -56 -195 Z" fill="#6b4a3a" ${o()}/>
    <circle cx="-60" cy="-196" r="10" fill="#ff8fa3" ${o(3)}/><circle cx="60" cy="-196" r="10" fill="#ff8fa3" ${o(3)}/>
    ${face({ y: -182, gap: 24, eye: 9 })}`,

  duck: () => `
    <path d="M -78 -92 L -120 -128 L -90 -58 Z" fill="#ffd166" ${o()}/>
    <ellipse cx="-28" cy="-6" rx="26" ry="10" fill="#ffb347" ${o()}/><ellipse cx="28" cy="-6" rx="26" ry="10" fill="#ffb347" ${o()}/>
    <ellipse cx="0" cy="-85" rx="88" ry="68" fill="#ffe08a" ${o()}/>
    <path d="M -50 -92 Q -10 -50 42 -86 Q 10 -122 -50 -92 Z" fill="#ffd166" ${o()}/>
    <circle cx="25" cy="-175" r="55" fill="#ffe08a" ${o()}/>
    <path d="M 25 -229 Q 12 -250 32 -256" fill="none" ${o()}/>
    <ellipse cx="25" cy="-160" rx="28" ry="14" fill="#ffb347" ${o()}/>
    ${face({ x: 25, y: -186, gap: 26, smile: 0 })}`,

  bear: () => `
    <circle cx="-50" cy="-245" r="26" fill="#d9a577" ${o()}/><circle cx="-50" cy="-245" r="13" fill="#f1d3ae"/>
    <circle cx="50" cy="-245" r="26" fill="#d9a577" ${o()}/><circle cx="50" cy="-245" r="13" fill="#f1d3ae"/>
    <ellipse cx="-40" cy="-8" rx="32" ry="15" fill="#d9a577" ${o()}/><ellipse cx="40" cy="-8" rx="32" ry="15" fill="#d9a577" ${o()}/>
    <ellipse cx="0" cy="-85" rx="78" ry="82" fill="#d9a577" ${o()}/>
    <ellipse cx="0" cy="-78" rx="46" ry="54" fill="#f1d3ae"/>
    <ellipse cx="-82" cy="-100" rx="22" ry="36" transform="rotate(20 -82 -100)" fill="#d9a577" ${o()}/>
    <ellipse cx="82" cy="-100" rx="22" ry="36" transform="rotate(-20 82 -100)" fill="#d9a577" ${o()}/>
    <circle cx="0" cy="-190" r="66" fill="#d9a577" ${o()}/>
    <ellipse cx="0" cy="-172" rx="30" ry="22" fill="#f1d3ae" ${o()}/>
    <ellipse cx="0" cy="-181" rx="10" ry="7" fill="${INK}"/>
    <path d="M -10 -166 Q 0 -156 10 -166" fill="none" ${o(3)}/>
    ${face({ y: -204, gap: 30, smile: 0 })}`,
}

// ───────────── Đạo cụ (gốc = đáy, trừ khi ghi chú) ─────────────
const star = (r = 40, smile = false) => {
  const pts = Array.from({ length: 10 }, (_, i) => {
    const a = (Math.PI / 5) * i - Math.PI / 2
    const rad = i % 2 === 0 ? r : r * 0.45
    return `${(Math.cos(a) * rad).toFixed(1)},${(Math.sin(a) * rad).toFixed(1)}`
  }).join(' ')
  return `<circle r="${r * 1.35}" fill="#ffe08a" opacity=".28"/><polygon points="${pts}" fill="#ffe08a" ${o(3.5)}/>
    ${smile ? `<circle cx="-8" cy="-2" r="3" fill="${INK}"/><circle cx="8" cy="-2" r="3" fill="${INK}"/><path d="M -6 8 Q 0 14 6 8" fill="none" ${o(2.5)}/>` : ''}`
}

const props = {
  carrot: () => `
    <path d="M 0 -78 Q -24 -112 -32 -98 M 0 -78 Q 0 -122 5 -114 M 0 -78 Q 24 -110 32 -96" fill="none" stroke="#6cc190" stroke-width="8" stroke-linecap="round"/>
    <path d="M -17 -72 Q 0 -92 17 -72 L 4 -2 Q 0 5 -4 -2 Z" fill="#ffcf5c" ${o()}/>
    <path d="M -9 -50 H 6 M -5 -30 H 8" stroke="#e8a93a" stroke-width="3.5" stroke-linecap="round"/>`,
  star: () => star(40),
  smilestar: () => star(40, true),
  heart: () => `<path d="M 0 22 C -50 -12 -28 -48 0 -22 C 28 -48 50 -12 0 22 Z" fill="#ff9e8f" ${o(3.5)}/>`,
  flower: (op = {}) => {
    const c = op.color ?? '#ffb4a2'
    const petals = Array.from({ length: 6 }, (_, i) => {
      const a = (Math.PI / 3) * i
      return `<circle cx="${(Math.cos(a) * 17).toFixed(1)}" cy="${(Math.sin(a) * 17 - 72).toFixed(1)}" r="13" fill="${c}" ${o(2.5)}/>`
    }).join('')
    const centre = op.smile ? 13 : 10
    return `<path d="M 0 0 L 0 -62" stroke="#6cc190" stroke-width="7" stroke-linecap="round"/>
      <ellipse cx="14" cy="-28" rx="14" ry="7" transform="rotate(-30 14 -28)" fill="#8fd3a8" ${o(2.5)}/>
      ${petals}<circle cx="0" cy="-72" r="${centre}" fill="#ffe08a" ${o(2.5)}/>
      ${op.smile ? `<circle cx="-5" cy="-74" r="2" fill="${INK}"/><circle cx="5" cy="-74" r="2" fill="${INK}"/><path d="M -4 -68 Q 0 -64 4 -68" fill="none" stroke="${INK}" stroke-width="1.8" stroke-linecap="round"/>` : ''}`
  },
  apple: () => `
    <path d="M 0 -42 Q 4 -54 14 -56" fill="none" stroke="#6b4a3a" stroke-width="4" stroke-linecap="round"/>
    <ellipse cx="12" cy="-52" rx="9" ry="5" transform="rotate(-20 12 -52)" fill="#6cc190"/>
    <circle cx="0" cy="-22" r="22" fill="#ff7d7d" ${o(3.5)}/><path d="M -10 -30 Q -14 -22 -10 -16" fill="none" stroke="#fff" stroke-width="3" stroke-linecap="round" opacity=".7"/>`,
  basket: () => `
    <circle cx="-22" cy="-52" r="17" fill="#ff7d7d" ${o(3)}/><circle cx="6" cy="-60" r="17" fill="#ff7d7d" ${o(3)}/><circle cx="30" cy="-50" r="17" fill="#ff7d7d" ${o(3)}/>
    <path d="M -50 -48 L 50 -48 L 38 0 L -38 0 Z" fill="#e0b27a" ${o()}/>
    <path d="M -44 -30 H 44 M -41 -14 H 41" stroke="#c9975c" stroke-width="3"/>`,
  rocket: () => `
    <path d="M -42 -52 L -74 -14 L -42 -26 Z" fill="#ff9e8f" ${o()}/><path d="M 42 -52 L 74 -14 L 42 -26 Z" fill="#ff9e8f" ${o()}/>
    <path d="M -18 -30 Q 0 24 18 -30 Z" fill="#ffcf5c" ${o(3)}/>
    <path d="M 0 -160 Q 48 -108 42 -30 L -42 -30 Q -48 -108 0 -160 Z" fill="#fff" ${o()}/>
    <path d="M 0 -160 Q 22 -138 30 -112 L -30 -112 Q -22 -138 0 -160 Z" fill="#ff9e8f" ${o(3)}/>
    <circle cx="0" cy="-82" r="17" fill="#a9d8f5" ${o()}/><circle cx="-5" cy="-87" r="4" fill="#fff"/>`,
  butterfly: () => `
    <ellipse cx="-16" cy="-8" rx="17" ry="12" transform="rotate(-25 -16 -8)" fill="#ffe08a" ${o(3)}/>
    <ellipse cx="16" cy="-8" rx="17" ry="12" transform="rotate(25 16 -8)" fill="#ffb4a2" ${o(3)}/>
    <ellipse cx="0" cy="0" rx="4" ry="14" fill="${INK}"/>`,
  flag: () => `
    <path d="M 0 0 L 0 -150" stroke="${INK}" stroke-width="6" stroke-linecap="round"/>
    <path d="M 3 -150 L 75 -128 L 3 -104 Z" fill="#ff9e8f" ${o(3.5)}/>`,
  honey: () => `
    <path d="M -32 -52 Q -44 -10 -26 0 H 26 Q 44 -10 32 -52 Z" fill="#ffcf5c" ${o()}/>
    <rect x="-36" y="-66" width="72" height="16" rx="8" fill="#e8a93a" ${o()}/>
    <path d="M -30 -66 Q -30 -90 -10 -86 Q 0 -80 -8 -66" fill="#ffcf5c" ${o(3)}/>`,
  rainbow: () => {
    const cols = ['#ff9e8f', '#ffcf5c', '#b8e6c9', '#a9d8f5', '#d6c6f0']
    return cols
      .map((c, i) => {
        const r = 150 - i * 18
        return `<path d="M ${-r} 0 A ${r} ${r} 0 0 1 ${r} 0" fill="none" stroke="${c}" stroke-width="20" opacity=".95"/>`
      })
      .join('')
  },
  book: () => `
    <path d="M -126 -58 L -126 2 Q -62 -14 0 8 Q 62 -14 126 2 L 126 -58 Z" fill="#a9d8f5" ${o()}/>
    <path d="M 0 -52 Q -56 -80 -116 -66 L -116 -8 Q -56 -24 0 0 Z" fill="#fff" ${o()}/>
    <path d="M 0 -52 Q 56 -80 116 -66 L 116 -8 Q 56 -24 0 0 Z" fill="#fff" ${o()}/>
    <path d="M -96 -52 Q -56 -62 -22 -48 M -96 -36 Q -56 -46 -22 -32 M 96 -52 Q 56 -62 22 -48 M 96 -36 Q 56 -46 22 -32" fill="none" stroke="#d6c6f0" stroke-width="4" stroke-linecap="round"/>`,
}

// ───────────── Bối cảnh 800×600 ─────────────
const cloud = (x, y, s) =>
  `<g transform="translate(${x} ${y}) scale(${s})" fill="#fff"><ellipse cx="0" cy="0" rx="62" ry="26"/><circle cx="-26" cy="-18" r="26"/><circle cx="18" cy="-27" r="33"/></g>`

const gradient = (a, b) =>
  `<defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${a}"/><stop offset="1" stop-color="${b}"/></linearGradient></defs><rect width="800" height="600" fill="url(#g)"/>`

const specks = (seed, n, y0, y1, colors, r = 5) => {
  const rand = rng(seed)
  return Array.from({ length: n }, () => {
    const c = colors[Math.floor(rand() * colors.length)]
    return `<circle cx="${(rand() * 800).toFixed(0)}" cy="${(y0 + rand() * (y1 - y0)).toFixed(0)}" r="${(r * (0.6 + rand() * 0.8)).toFixed(1)}" fill="${c}"/>`
  }).join('')
}

const sun = (x = 650, y = 110) =>
  `<circle cx="${x}" cy="${y}" r="80" fill="#ffe08a" opacity=".35"/><circle cx="${x}" cy="${y}" r="54" fill="#ffe08a"/>`

const scenes = {
  meadow: () => `${gradient('#bfe5fa', '#eaf7fd')}${sun()}${cloud(140, 120, 1)}${cloud(470, 70, 0.7)}${cloud(720, 250, 0.6)}
    <path d="M -20 420 Q 200 330 420 400 T 820 380 V 620 H -20 Z" fill="#b8e6c9"/>
    <path d="M -20 480 Q 250 410 500 470 T 820 450 V 620 H -20 Z" fill="#9bd9b3"/>
    ${specks(11, 22, 500, 590, ['#fff', '#ffe08a', '#ffc9d0'], 6)}`,

  garden: () => `${gradient('#ffe3d3', '#fff6ee')}${sun(120, 100)}${cloud(500, 90, 0.8)}${cloud(700, 200, 0.55)}
    <path d="M -20 410 Q 300 380 820 410 V 620 H -20 Z" fill="#b8e6c9"/>
    ${Array.from({ length: 14 }, (_, i) => `<path d="M ${i * 62 - 20} 440 V 345 Q ${i * 62 + 10} 325 ${i * 62 + 40} 345 V 440 Z" fill="#fff" ${o(3)}/>`).join('')}
    <rect x="-10" y="372" width="830" height="12" fill="#fff" ${o(3)}/><rect x="-10" y="408" width="830" height="12" fill="#fff" ${o(3)}/>
    <path d="M -20 470 Q 300 430 820 465 V 620 H -20 Z" fill="#9bd9b3"/>
    ${specks(7, 20, 490, 590, ['#fff', '#ffb4a2', '#ffe08a', '#d6c6f0'], 6)}`,

  forest: () => {
    const trees = [[60, 0.9, '#9bd9b3'], [230, 1.1, '#8ecfa5'], [420, 0.85, '#9bd9b3'], [590, 1.15, '#8ecfa5'], [750, 0.9, '#9bd9b3']]
      .map(([x, s, c]) => `<g transform="translate(${x} 470) scale(${s})"><rect x="-16" y="-200" width="32" height="200" rx="10" fill="#d2ad84"/><circle cx="0" cy="-230" r="78" fill="${c}"/><circle cx="-52" cy="-190" r="52" fill="${c}"/><circle cx="52" cy="-190" r="52" fill="${c}"/></g>`)
      .join('')
    return `${gradient('#dff3e6', '#bfe6cd')}${sun(690, 90)}${trees}
      <path d="M -20 470 Q 300 430 820 465 V 620 H -20 Z" fill="#a8dbb7"/>
      <path d="M -20 520 Q 300 490 820 515 V 620 H -20 Z" fill="#8ecfa5"/>
      ${specks(5, 16, 520, 595, ['#fff', '#ffe08a', '#ffc9d0'], 5)}`
  },

  night: () => `${gradient('#3d3b78', '#7a6bb8')}
    ${specks(3, 34, 20, 340, ['#fff', '#fff6d6', '#ffe08a'], 3.5)}
    <circle cx="150" cy="115" r="56" fill="#fff6d6"/><circle cx="130" cy="100" r="9" fill="#f0e4b8"/><circle cx="170" cy="135" r="12" fill="#f0e4b8"/><circle cx="168" cy="92" r="6" fill="#f0e4b8"/>
    <path d="M -20 430 Q 200 360 420 420 T 820 400 V 620 H -20 Z" fill="#8f84c8"/>
    <path d="M -20 490 Q 250 430 500 485 T 820 465 V 620 H -20 Z" fill="#7b70b8"/>`,

  space: () => `${gradient('#2b2860', '#4a3f8d')}
    ${specks(9, 40, 10, 420, ['#fff', '#fff6d6', '#a9d8f5'], 3.5)}
    <circle cx="650" cy="150" r="72" fill="#ffb4a2" ${o(4)}/><ellipse cx="650" cy="150" rx="118" ry="24" transform="rotate(-18 650 150)" fill="none" stroke="#ffe08a" stroke-width="9"/>
    <circle cx="120" cy="210" r="38" fill="#a9d8f5" ${o(4)}/><circle cx="108" cy="198" r="9" fill="#8fc3e6"/>
    <ellipse cx="400" cy="650" rx="560" ry="170" fill="#d6c6f0"/>
    <ellipse cx="200" cy="540" rx="52" ry="12" fill="#bfb0e0"/><ellipse cx="610" cy="570" rx="70" ry="14" fill="#bfb0e0"/><ellipse cx="420" cy="590" rx="36" ry="9" fill="#bfb0e0"/>`,

  pond: () => `${gradient('#bfe5fa', '#eaf7fd')}${sun()}${cloud(160, 110, 0.95)}${cloud(480, 60, 0.65)}
    <path d="M -20 400 Q 200 340 420 390 T 820 370 V 620 H -20 Z" fill="#b8e6c9"/>
    <ellipse cx="400" cy="450" rx="340" ry="72" fill="#8fcff0"/><ellipse cx="400" cy="450" rx="340" ry="72" fill="none" ${o(3)} opacity=".25"/>
    <path d="M 220 440 Q 260 430 300 440 M 470 465 Q 520 452 570 465" fill="none" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity=".8"/>
    <ellipse cx="300" cy="470" rx="30" ry="9" fill="#6cc190"/><ellipse cx="520" cy="430" rx="24" ry="7" fill="#6cc190"/>
    ${[40, 70, 740, 765].map((x, i) => `<path d="M ${x} 520 Q ${x + 6} 440 ${x + (i % 2 ? -10 : 10)} 400" stroke="#6cc190" stroke-width="6" fill="none" stroke-linecap="round"/><ellipse cx="${x + (i % 2 ? -10 : 10)}" cy="392" rx="9" ry="22" fill="#a67c52"/>`).join('')}
    <path d="M -20 515 Q 300 490 820 510 V 620 H -20 Z" fill="#9bd9b3"/>`,
}

// ───────────── Lắp ghép ─────────────
function drawItem([name, x, y, s = 1, flip = false, rot = 0, opts = {}]) {
  const isChar = name in characters
  const inner = isChar ? characters[name]() : props[name](opts)
  const shadow = isChar ? '<ellipse cx="0" cy="4" rx="92" ry="12" fill="#000" opacity=".08"/>' : ''
  return `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${flip ? -s : s} ${s})">${shadow}${inner}</g>`
}

function writeSvg(file, scene, items, { w = 800, h = 600, bg } = {}) {
  const body = `${bg ?? (scene ? scenes[scene]() : '')}${items.map(drawItem).join('')}`
  writeFileSync(
    `${OUT}${file}.svg`,
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">${body}</svg>\n`,
  )
}

const pink = '#ffb4a2'
const lilac = '#d6c6f0'
const yellow = '#ffe08a'

const spec = {
  // 1. Thỏ con và củ cà rốt vàng
  's1-cover': ['meadow', [['carrot', 570, 525, 1.6, false, 8], ['rabbit', 340, 525, 1.25], ['star', 650, 330, 0.5], ['star', 490, 300, 0.35]]],
  's1-1': ['garden', [['rabbit', 270, 545, 1], ['flower', 540, 548, 1.3, false, 0, { color: pink }], ['flower', 640, 552, 1.1, false, 0, { color: lilac }], ['flower', 110, 556, 0.9, false, 0, { color: yellow }]]],
  's1-2': ['meadow', [['rabbit', 290, 530, 1.1], ['carrot', 570, 530, 1.8], ['star', 570, 300, 0.7], ['star', 660, 360, 0.4], ['star', 480, 340, 0.4]]],
  's1-3': ['pond', [['rabbit', 230, 545, 1], ['duck', 540, 545, 0.95, true], ['carrot', 385, 545, 1.3, false, 8]]],
  's1-4': ['meadow', [['rabbit', 270, 530, 1], ['duck', 540, 530, 0.95, true], ['carrot', 395, 530, 1, false, -18], ['carrot', 420, 530, 1, false, 18], ['heart', 400, 300, 1.1], ['heart', 330, 340, 0.6]]],

  // 2. Rùa con chậm mà chắc
  's2-cover': ['forest', [['turtle', 380, 530, 1.4], ['flower', 110, 555, 1.1, false, 0, { color: pink }], ['flower', 700, 555, 1, false, 0, { color: lilac }]]],
  's2-1': ['forest', [['turtle', 270, 535, 1.1], ['rabbit', 600, 535, 0.9, true], ['flower', 460, 555, 1, false, 0, { color: yellow }]]],
  's2-2': ['meadow', [['turtle', 250, 530, 1.05], ['rabbit', 560, 530, 1, true], ['flower', 420, 550, 1.2, false, 0, { color: pink }]]],
  's2-3': ['meadow', [['rabbit', 200, 525, 0.95], ['turtle', 560, 530, 1.05], ['flower', 400, 556, 0.9, false, 0, { color: lilac }]]],
  's2-4': ['meadow', [['flag', 660, 535, 1.3], ['turtle', 430, 530, 1.3], ['star', 220, 250, 0.7], ['star', 320, 150, 0.45], ['heart', 560, 220, 0.9]]],

  // 3. Voi con biết chia sẻ
  's3-cover': ['meadow', [['elephant', 340, 530, 1.2], ['basket', 610, 535, 1.5], ['heart', 600, 280, 0.8]]],
  's3-1': ['meadow', [['elephant', 290, 530, 1.1], ['basket', 540, 535, 1.5]]],
  's3-2': ['forest', [['elephant', 230, 535, 1], ['bear', 570, 535, 1, true]]],
  's3-3': ['forest', [['elephant', 220, 535, 1], ['bear', 580, 535, 1, true], ['apple', 385, 535, 1.9], ['apple', 440, 535, 1.9], ['heart', 410, 260, 0.9]]],
  's3-4': ['meadow', [['elephant', 250, 530, 1], ['bear', 560, 530, 1, true], ['apple', 395, 530, 1.5], ['heart', 405, 250, 1], ['heart', 340, 300, 0.55], ['heart', 470, 310, 0.55]]],

  // 4. Mèo phi hành gia
  's4-cover': ['space', [['cat', 360, 535, 1.2], ['rocket', 630, 540, 1.3], ['star', 130, 380, 0.5], ['star', 560, 280, 0.4]]],
  's4-1': ['night', [['cat', 250, 535, 1], ['rocket', 560, 535, 1.45], ['star', 420, 250, 0.45]]],
  's4-2': ['space', [['rocket', 400, 440, 1.7, false, 18], ['star', 160, 330, 0.5], ['star', 650, 380, 0.5], ['star', 250, 120, 0.4]]],
  's4-3': ['space', [['cat', 290, 535, 1.1], ['smilestar', 520, 340, 1.1], ['smilestar', 620, 430, 0.8], ['smilestar', 450, 250, 0.7]]],
  's4-4': ['night', [['cat', 400, 535, 1.2], ['star', 190, 300, 0.6], ['star', 640, 280, 0.8], ['heart', 560, 360, 0.6]]],

  // 5. Bé Mai và khu vườn thần kỳ
  's5-cover': ['garden', [['girl', 360, 548, 1.25], ['flower', 150, 556, 1.3, false, 0, { color: pink }], ['flower', 610, 556, 1.5, false, 0, { color: lilac }], ['flower', 690, 562, 1.1, false, 0, { color: yellow }]]],
  's5-1': ['garden', [['girl', 280, 548, 1], ['flower', 520, 552, 1.2, false, 0, { color: pink }], ['flower', 610, 556, 1, false, 0, { color: yellow }], ['flower', 690, 552, 1.3, false, 0, { color: lilac }]]],
  's5-2': ['garden', [['girl', 220, 548, 1], ['flower', 540, 556, 2.4, false, 0, { color: yellow, smile: true }], ['flower', 690, 556, 1, false, 0, { color: pink }]]],
  's5-3': ['garden', [['girl', 220, 548, 1], ['flower', 430, 556, 1.4, false, 0, { color: pink }], ['flower', 540, 560, 1.7, false, 0, { color: lilac }], ['flower', 660, 556, 1.4, false, 0, { color: yellow }], ['heart', 500, 240, 0.8]]],
  's5-4': ['garden', [['rainbow', 400, 380, 2.3], ['girl', 400, 548, 1.1], ['flower', 140, 556, 1.4, false, 0, { color: pink }], ['flower', 250, 560, 1.1, false, 0, { color: yellow }], ['flower', 600, 556, 1.4, false, 0, { color: lilac }], ['flower', 700, 560, 1.2, false, 0, { color: pink }]]],

  // 6. Vịt con tìm mẹ
  's6-cover': ['pond', [['duck', 400, 548, 1.5], ['butterfly', 590, 300, 1.4, false, 12], ['flower', 110, 560, 1, false, 0, { color: pink }]]],
  's6-1': ['meadow', [['duck', 280, 530, 1.1], ['butterfly', 560, 250, 1.5, false, -10], ['butterfly', 620, 340, 0.9, false, 10]]],
  's6-2': ['pond', [['duck', 400, 548, 1.3]]],
  's6-3': ['pond', [['rabbit', 240, 548, 1], ['duck', 520, 548, 0.9, true], ['flower', 400, 560, 1, false, 0, { color: lilac }]]],
  's6-4': ['pond', [['duck', 560, 548, 1.4, true], ['duck', 320, 548, 0.8], ['heart', 440, 250, 1.1], ['heart', 380, 300, 0.6]]],

  // 7. Gấu con ngủ đông (chờ duyệt)
  's7-cover': ['forest', [['bear', 400, 535, 1.3], ['star', 150, 250, 0.4]]],
  's7-1': ['forest', [['bear', 300, 535, 1.2], ['flower', 560, 555, 1, false, 0, { color: lilac }]]],
  's7-2': ['night', [['bear', 400, 535, 1.2], ['star', 200, 300, 0.5], ['star', 620, 260, 0.6]]],

  // 8. Bé Na và cầu vồng (nháp)   9. Gấu con tìm mật ong (đang xử lý)
  's8-cover': ['garden', [['rainbow', 400, 380, 2.3], ['girl', 400, 548, 1.15], ['flower', 150, 556, 1.3, false, 0, { color: yellow }], ['flower', 660, 556, 1.3, false, 0, { color: pink }]]],
  's9-cover': ['forest', [['bear', 360, 535, 1.2], ['honey', 610, 540, 1.6]]],
}

for (const [file, [scene, items]] of Object.entries(spec)) writeSvg(file, scene, items)

// Hình minh họa chào mừng (nền trong suốt)
writeSvg(
  'hero',
  null,
  [
    ['rainbow', 400, 400, 2.5],
    ['bear', 600, 500, 1.0, true],
    ['rabbit', 200, 500, 1.0],
    ['duck', 400, 520, 0.9],
    ['book', 400, 592, 1.1],
  ],
  {
    bg: `${cloud(110, 110, 1)}${cloud(690, 90, 0.8)}${cloud(420, 40, 0.6)}
      <ellipse cx="400" cy="560" rx="395" ry="62" fill="#b8e6c9"/><ellipse cx="400" cy="575" rx="330" ry="38" fill="#9bd9b3"/>
      <circle cx="100" cy="540" r="8" fill="#ffc9d0"/><circle cx="700" cy="545" r="8" fill="#ffe08a"/><circle cx="60" cy="560" r="6" fill="#fff"/><circle cx="745" cy="560" r="6" fill="#fff"/>`,
  },
)

// Logo (biểu tượng) 128×128
writeFileSync(
  `${OUT}logo.svg`,
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" width="128" height="128"><rect x="6" y="6" width="116" height="116" rx="34" fill="#d8f06a" ${o(5)}/>
  <g transform="translate(64 40) scale(.62)">${props.smilestar()}</g>
  <g transform="translate(64 108) scale(.42)">${props.book()}</g></svg>\n`,
)
// favicon dùng chung logo
writeFileSync(
  fileURLToPath(new URL('../public/favicon.svg', import.meta.url)),
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128"><rect x="6" y="6" width="116" height="116" rx="34" fill="#d8f06a" ${o(5)}/>
  <g transform="translate(64 40) scale(.62)">${props.smilestar()}</g>
  <g transform="translate(64 108) scale(.42)">${props.book()}</g></svg>\n`,
)

console.log(`Đã tạo ${Object.keys(spec).length + 2} hình trong public/illustrations/`)
