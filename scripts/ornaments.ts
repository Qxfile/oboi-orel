/**
 * Генератор бесшовных орнаментов.
 *
 * В CC0-библиотеках орнамента нет — есть только структурная фактура основы.
 * Поэтому рисунок рисуем сами: так гарантирована бесшовность, раппорт под
 * контролем, а лицензии чистые.
 *
 * Выход — SVG, белые формы на чёрном. Это карта высоты и одновременно маска
 * орнамента: из неё дальше считаются normal, roughness и albedo.
 *
 * Бесшовность: мотив ставится в центр тайла и во все четыре угла. То, что
 * вылезает за край, входит с противоположной стороны той же копией.
 */

export type OrnamentKind = 'none' | 'botanical' | 'damask' | 'deco'

const TILE = 1000

/** Лист-капля. Растёт из (0,0) вдоль -Y, отклоняясь на bend. */
function leaf(len: number, width: number, bend: number): string {
  const w = width / 2
  return [
    `M 0 0`,
    `C ${w} ${-len * 0.18} ${w + bend} ${-len * 0.55} ${bend * 0.6} ${-len}`,
    `C ${-w + bend} ${-len * 0.55} ${-w} ${-len * 0.18} 0 0`,
    `Z`,
  ].join(' ')
}

/** Завиток: дуга переменной толщины, имитирует акантовый ус. */
export function scroll(r: number, thick: number, sweep: number): string {
  const a0 = -Math.PI / 2
  const a1 = a0 + sweep
  const p = (a: number, rr: number) =>
    `${(Math.cos(a) * rr).toFixed(2)} ${(Math.sin(a) * rr).toFixed(2)}`
  return [
    `M ${p(a0, r)}`,
    `A ${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 1 ${p(a1, r * 0.62)}`,
    `A ${r * 0.62 - thick} ${r * 0.62 - thick} 0 ${sweep > Math.PI ? 1 : 0} 0 ${p(a0, r - thick)}`,
    `Z`,
  ].join(' ')
}

/**
 * Дамасковый мотив в ШТРИХЕ, а не в заливке.
 *
 * Залитые массы обнажают каждую неточную кривую и читаются мультяшно.
 * Настоящие люксовые обои чаще построены линией — это шелкография,
 * тон-в-тон, и линия куда элегантнее и прощает огрехи рисунка.
 *
 * Мелкие заливки оставлены точечно: они дают акценты, за которые
 * цепляется глаз, иначе рисунок распадается в сетку.
 */
function damaskMotif(): string {
  const half: string[] = []
  const L = (d: string, w = 9) =>
    `<path fill="none" stroke="#fff" stroke-width="${w}" stroke-linecap="round" d="${d}" />`

  // Огива: основной контур
  const ogee = `M 0 300
    C 100 246 176 162 182 56
    C 188 -50 134 -156 58 -226
    C 34 -250 14 -274 0 -302`
  half.push(L(ogee, 11))

  // Внутреннее эхо — тонкая вторая линия, приём шелкографии
  half.push(
    L(`M 0 262
       C 84 214 148 142 153 50
       C 158 -44 110 -138 44 -200
       C 24 -220 10 -240 0 -262`, 4.5),
  )

  // Тонкий ус наружу: тянется к соседнему мотиву и вяжет решётку
  half.push(
    L(`M 178 74
       C 226 96 250 140 236 182
       C 226 212 196 222 178 204
       C 166 192 170 172 186 170`, 6),
  )

  // Внутренняя палметта: стебель линией, листья мелкой заливкой
  half.push(L(`M 0 236 C 8 180 6 120 0 58`, 7))
  const pairs: [number, number, number][] = [
    [214, 58, 46],
    [166, 50, 38],
    [118, 42, 30],
    [70, 32, 22],
  ]
  for (const [y, len, rot] of pairs) {
    half.push(`<g transform="translate(0 ${y}) rotate(${rot})">
      <path d="${leaf(len, len * 0.42, len * 0.16)}" /></g>`)
    half.push(L(`M 0 ${y} C ${len * 0.5} ${y - len * 0.3} ${len * 0.8} ${
      y - len * 0.7
    } ${len * 0.86} ${y - len}`, 4))
  }

  // Сердцевина
  half.push(`<g transform="translate(0 40)"><path d="${leaf(96, 44, 0)}" /></g>`)
  half.push(`<circle cx="0" cy="-38" r="16" />`)
  half.push(L(`M 0 -70 C 26 -104 30 -150 12 -186`, 5))
  half.push(`<g transform="translate(20 -196) rotate(16)">
    <path d="${leaf(52, 26, 8)}" /></g>`)

  // Навершие
  half.push(`<circle cx="0" cy="-318" r="11" />`)

  // Нижний завиток
  half.push(L(`M 34 300 C 66 314 78 344 62 362 C 50 374 32 368 32 352`, 6))

  const body = half.join('\n')
  return `<g>${body}<g transform="scale(-1 1)">${body}</g></g>`
}

/**
 * Ар-деко: чешуя из вложенных дуг.
 *
 * План Б на случай, если дамаск выйдет «компьютерным». Геометрия
 * процедурно получается красиво почти всегда, а «дорого» читается
 * не хуже — за счёт плотного ритма и тонких линий.
 *
 * Раскладка своя: чешуя мостится рядами со сдвигом на полшага,
 * общая раскладка через tileLayout ей не нужна.
 */
export function decoTile(): string {
  const cols = 4
  const r = TILE / cols / 2
  const rows = Math.round(TILE / r)
  const parts: string[] = []

  const arc = (cx: number, cy: number, rr: number, w: number) =>
    `<path fill="none" stroke="#fff" stroke-width="${w}" stroke-linecap="round"
       d="M ${(cx - rr).toFixed(1)} ${cy.toFixed(1)}
          A ${rr.toFixed(1)} ${rr.toFixed(1)} 0 0 1 ${(cx + rr).toFixed(1)} ${cy.toFixed(1)}" />`

  for (let row = -1; row <= rows; row++) {
    const cy = row * r
    const shift = row % 2 === 0 ? 0 : r
    for (let col = -1; col <= cols + 1; col++) {
      const cx = col * r * 2 + shift
      parts.push(arc(cx, cy, r * 0.98, 9))
      parts.push(arc(cx, cy, r * 0.68, 5))
      parts.push(arc(cx, cy, r * 0.4, 4))
      parts.push(`<circle cx="${cx.toFixed(1)}" cy="${(cy - r * 0.16).toFixed(1)}" r="6" />`)
    }
  }

  return parts.join('\n')
}

/** Ботаническая веточка — свободнее и прощает неточность рисунка. */
function botanicalMotif(seed: number): string {
  const rnd = mulberry(seed)
  const parts: string[] = []

  // Стебель
  parts.push(`<path d="M 0 150 C ${-14 + rnd() * 28} 80 ${-10 + rnd() * 20} 10 ${
    -6 + rnd() * 12
  } -140" fill="none" stroke="#fff" stroke-width="7" stroke-linecap="round" />`)

  // Листья попарно, уменьшаются к верхушке
  const n = 5
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1)
    const y = 120 - t * 250
    const len = 108 - t * 46
    const w = 46 - t * 18
    const tilt = 46 - t * 12
    parts.push(`<g transform="translate(0 ${y.toFixed(1)}) rotate(${tilt})">
      <path d="${leaf(len, w, 14)}" /></g>`)
    parts.push(`<g transform="translate(0 ${(y - 16).toFixed(1)}) rotate(${-tilt})">
      <path d="${leaf(len * 0.92, w * 0.92, -14)}" /></g>`)
  }

  // Бутон на верхушке
  parts.push(`<g transform="translate(${(-6 + rnd() * 12).toFixed(1)} -140)">
    <path d="${leaf(46, 30, 0)}" /></g>`)

  return `<g>${parts.join('\n')}</g>`
}

function mulberry(a: number) {
  return () => {
    a |= 0
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** Расстановка, дающая бесшовность: центр + четыре угла. */
function tileLayout(motif: string, scale: number): string {
  const at = (x: number, y: number, extra = '') =>
    `<g transform="translate(${x} ${y}) scale(${scale}) ${extra}">${motif}</g>`
  return [
    at(TILE / 2, TILE / 2),
    at(0, 0),
    at(TILE, 0),
    at(0, TILE),
    at(TILE, TILE),
  ].join('\n')
}

export function ornamentSvg(kind: OrnamentKind): string {
  const head = `<svg xmlns="http://www.w3.org/2000/svg" width="${TILE}" height="${TILE}" viewBox="0 0 ${TILE} ${TILE}">
    <rect width="${TILE}" height="${TILE}" fill="#000"/>
    <g fill="#fff">`
  const foot = `</g></svg>`

  if (kind === 'none') return head + foot

  if (kind === 'deco') {
    return head + decoTile() + foot
  }

  if (kind === 'damask') {
    return head + tileLayout(damaskMotif(), 1.18) + foot
  }

  // botanical: пять веточек в полукирпичной раскладке + краевые дубли
  const sprigs: string[] = []
  const spots: [number, number, number, number][] = [
    [500, 500, 0, 1.0],
    [0, 250, -18, 0.86],
    [1000, 250, -18, 0.86],
    [0, 750, 16, 0.9],
    [1000, 750, 16, 0.9],
    [250, 0, 8, 0.78],
    [750, 1000, -8, 0.78],
    [250, 1000, 8, 0.78],
    [750, 0, -8, 0.78],
  ]
  spots.forEach(([x, y, rot, s], i) => {
    sprigs.push(
      `<g transform="translate(${x} ${y}) rotate(${rot}) scale(${s})">${botanicalMotif(
        i + 7,
      )}</g>`,
    )
  })
  return head + sprigs.join('\n') + foot
}
