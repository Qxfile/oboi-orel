/**
 * ПАРТИТУРА СЦЕНЫ — одно место для всех чисел, привязанных к скроллу.
 *
 * Раньше числа лежали долями прогресса (закат = 0.68–0.89), а высоты актов
 * жили в CSS, и связь между ними держалась на комментарии «поменял высоту —
 * не забудь пересчитать». Пока набор был один, на эту мину можно было
 * не наступать. У портрета своя длина актов (акту 2 нужен скролл под проезд
 * камеры вдоль стены), и вторая карта долей означала бы два набора чисел,
 * которые надо синхронизировать руками при каждой правке света.
 *
 * Поэтому события задаются ЯКОРЕМ: акт + доля внутри этого акта. Якорь
 * не зависит от длины актов. Доли прогресса, которые ждёт остальной код,
 * вычисляются из якорей и высот. Высоты живут здесь же и уезжают в CSS
 * переменными — источник правды один.
 *
 * Проверено: на ландшафтных высотах партитура воспроизводит прежние числа
 * с точностью до 0.001 прогресса.
 */

/** Высоты актов сцены, svh. Акт 4 — последний экран, он же длина «хвоста». */
export interface ActHeights {
  a1: number
  a2: number
  a3: number
  a4: number
}

/**
 * Акт 1 длинный втрое: раскатка шести полос — самое длинное событие сцены,
 * на одном экране она проскакивает так, что зритель не успевает понять,
 * что произошло.
 *
 * В портрете длиннее ещё и акт 2. Причина не в темпе, а в кадре: стену
 * 6.4 м в портретный кадр не впихнуть ни при каких настройках, поэтому
 * масштаб даётся не шириной, а движением — камера едет вдоль стены. Акту 3
 * добавлено меньше: там камера как раз СТОИТ, едет только свет, и лишний
 * скролл на неподвижном кадре читается как зависание.
 */
export const ACT_HEIGHTS: Record<'landscape' | 'portrait', ActHeights> = {
  landscape: { a1: 320, a2: 100, a3: 100, a4: 100 },
  portrait: { a1: 320, a2: 220, a3: 120, a4: 100 },
}

/** Якорь события: номер акта и доля внутри него. */
type Anchor = readonly [act: 1 | 2 | 3 | 4, t: number]

/** Отрезок в долях прогресса — то, чем пользуется остальной код. */
export interface Segment {
  from: number
  to: number
}

export interface CollectionKey {
  /** Прогресс, на котором НАЧИНАЕТСЯ растворение в эту коллекцию */
  at: number
  /** Длина растворения в долях прогресса */
  span: number
  /** Позиция в site.collections */
  index: number
}

export interface Timeline {
  heights: ActHeights
  /** Длина прокрутки сцены, svh: полная высота минус экран */
  span: number
  /** Оклейка стены (акт 1) */
  paste: Segment
  /** Порядок коллекций на стене */
  collections: CollectionKey[]
  /** Закат: свет в сцене и палитра HTML едут по одному отрезку */
  sunset: Segment
  /** Макро-акт: камера у самой стены, блик ползёт по золоту */
  macro: Segment
}

/**
 * ПАРТИТУРА. Единственный набор режиссёрских чисел на обе версии.
 *
 * Драматургия: стену КЛЕЯТ СРАЗУ МРАМОРОМ. Дорогое зритель видит не через
 * полминуты скролла, а в первом же кадре, где вообще что-то происходит —
 * и дальше смотрит уже понимая, что здесь такое бывает. Раскатка рулона
 * и есть крючок, отдельный ему не нужен.
 *
 * Дальше стена спускается ко льну — с него начинается выбор — и идёт
 * восхождение, которое приводит к тому же мрамору уже на закате.
 *
 * Почему мрамор доигрывает в финале, если его показали первым: люкс на
 * этих обоях делает roughness/metalness, а не цвет. Матовый камень
 * и зеркальное золото читаются только при низком косом свете. В дневной
 * раскатке мрамор работает силуэтом и рисунком, блеск ему даёт закат —
 * так что второй показ не повтор, а другой предмет.
 *
 * Индексы коллекций: 0 лён, 1 ботаника, 2 дамаск, 3 мрамор.
 */
const SCORE = {
  paste: { from: [1, 0.049] as Anchor, to: [1, 0.683] as Anchor },

  collections: [
    // мрамор — им же и клеят стену
    { at: [1, 0] as Anchor, span: 0, index: 3 },
    // Пауза после оклейки: мрамору дают постоять на стене целиком, прежде
    // чем уводить. Уход раньше съедает сам показ
    { at: [1, 0.764] as Anchor, span: 26, index: 0 },
    { at: [2, 0.076] as Anchor, span: 31, index: 1 },
    { at: [2, 0.544] as Anchor, span: 31, index: 2 },
    // мрамор — теперь уже на закате
    { at: [3, 0.064] as Anchor, span: 31, index: 3 },
  ],

  // Начинается в акте 2, заканчивается в акте 3 — поэтому у отрезка
  // два якоря в разных актах, а не один «акт целиком»
  sunset: { from: [2, 0.336] as Anchor, to: [3, 0.428] as Anchor },

  macro: { from: [3, 0.48] as Anchor, to: [3, 1] as Anchor },
} as const

/** Якорь → svh от верха сцены. */
function toSvh(h: ActHeights, [act, t]: Anchor): number {
  const before = act === 1 ? 0 : act === 2 ? h.a1 : act === 3 ? h.a1 + h.a2 : h.a1 + h.a2 + h.a3
  const own = act === 1 ? h.a1 : act === 2 ? h.a2 : act === 3 ? h.a3 : h.a4
  return before + own * t
}

/**
 * Партитура + высоты → доли прогресса.
 *
 * Длина прокрутки — полная высота сцены минус экран: ScrollTrigger идёт
 * от `top top` до `bottom bottom`, то есть последний экран (акт 4) целиком
 * уходит в хвост и сам по себе не прокручивается.
 */
export function makeTimeline(heights: ActHeights): Timeline {
  const span = heights.a1 + heights.a2 + heights.a3 + heights.a4 - 100
  const p = (a: Anchor) => toSvh(heights, a) / span

  return {
    heights,
    span,
    paste: { from: p(SCORE.paste.from), to: p(SCORE.paste.to) },
    collections: SCORE.collections.map((k) => ({
      at: p(k.at),
      span: k.span / span,
      index: k.index,
    })),
    sunset: { from: p(SCORE.sunset.from), to: p(SCORE.sunset.to) },
    macro: { from: p(SCORE.macro.from), to: p(SCORE.macro.to) },
  }
}

/**
 * Высоты уезжают в CSS переменными, которые читают `.stage__act`.
 * В самом CSS прописаны ландшафтные значения по умолчанию — чтобы
 * до выполнения JS страница уже была верной.
 */
export function applyActHeights(h: ActHeights): void {
  const root = document.documentElement.style
  root.setProperty('--act-1', `${h.a1}svh`)
  root.setProperty('--act-2', `${h.a2}svh`)
  root.setProperty('--act-3', `${h.a3}svh`)
  root.setProperty('--act-4', `${h.a4}svh`)
}

/**
 * Якорь → доля прогресса. Нужен камере: её ключевые кадры тоже привязаны
 * к актам, а не к абсолютным долям — иначе при смене длины акта весь
 * облёт пришлось бы пересчитывать руками.
 */
export function anchorProgress(t: Timeline, act: 1 | 2 | 3 | 4, at: number): number {
  return toSvh(t.heights, [act, at]) / t.span
}

export const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Локальный прогресс 0..1 внутри отрезка. */
export const track = (p: number, from: number, to: number) =>
  clamp01((p - from) / (to - from))

/**
 * Что сейчас на стене: коллекция снизу, коллекция сверху и доля,
 * на которую верхняя проступила. Переход может идти в любую сторону —
 * после оклейки стена спускается со мрамора обратно ко льну.
 */
export function collectionMix(
  keys: CollectionKey[],
  p: number,
): { from: number; to: number; blend: number } {
  let from = keys[0]!.index
  let to = from
  let blend = 0

  for (let j = 1; j < keys.length; j++) {
    const key = keys[j]!
    const t = track(p, key.at, key.at + key.span)
    if (t >= 1) {
      from = key.index
      to = key.index
      blend = 0
      continue
    }
    if (t > 0) {
      from = keys[j - 1]!.index
      to = key.index
      blend = t
    }
    break
  }

  return { from, to, blend }
}
