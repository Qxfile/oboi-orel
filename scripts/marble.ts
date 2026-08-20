/**
 * Процедурный мрамор с золотыми прожилками.
 *
 * Орнамент рисуется формами, мрамор — нет. Здесь работает шум:
 * разводы камня это доменное искажение (domain warping), а прожилки —
 * ridged-шум, то есть складка |шум| вывернутая наизнанку.
 *
 * Бесшовность: решётка шума замыкается по модулю периода, а период каждой
 * октавы равен её частоте. Доменное искажение периодичность не ломает —
 * периодическая функция от периодического аргумента остаётся периодической.
 */

const hash = (x: number, y: number, s: number): number => {
  let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}

const fade = (t: number) => t * t * t * (t * (t * 6 - 15) + 10)
const lerp = (a: number, b: number, t: number) => a + (b - a) * t
const mod = (a: number, n: number) => ((a % n) + n) % n
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v)

/** Периодический value-noise: решётка замыкается на периоде P. */
function vnoise(x: number, y: number, P: number, seed: number): number {
  const xi = Math.floor(x)
  const yi = Math.floor(y)
  const u = fade(x - xi)
  const v = fade(y - yi)
  const x0 = mod(xi, P)
  const y0 = mod(yi, P)
  const x1 = mod(xi + 1, P)
  const y1 = mod(yi + 1, P)
  return lerp(
    lerp(hash(x0, y0, seed), hash(x1, y0, seed), u),
    lerp(hash(x0, y1, seed), hash(x1, y1, seed), u),
    v,
  )
}

/** Фрактальный шум. Период каждой октавы равен её частоте — отсюда тайлинг. */
export function fbm(x: number, y: number, base: number, oct: number, seed: number): number {
  let sum = 0
  let amp = 0.5
  let norm = 0
  let f = base
  for (let i = 0; i < oct; i++) {
    sum += vnoise(x * f, y * f, f, seed + i * 101) * amp
    norm += amp
    amp *= 0.5
    f *= 2
  }
  return sum / norm
}

export interface MarbleFields {
  /** Облачность камня, 0..1 */
  stone: Float32Array
  /** Тёплая/холодная зона, 0 = серый, 1 = бежевый */
  warmth: Float32Array
  /** Золотые прожилки, 0..1 */
  vein: Float32Array
  /** Тонкие тёмные волоски-трещины, 0..1 */
  crack: Float32Array
  /** Блёстки внутри прожилок, 0..1 */
  glitter: Float32Array
}

export function marbleFields(res: number, seed = 7): MarbleFields {
  const n = res * res
  const stone = new Float32Array(n)
  const warmth = new Float32Array(n)
  const vein = new Float32Array(n)
  const crack = new Float32Array(n)
  const glitter = new Float32Array(n)

  const smooth = (e0: number, e1: number, x: number) => {
    const t = clamp01((x - e0) / (e1 - e0))
    return t * t * (3 - 2 * t)
  }

  for (let py = 0; py < res; py++) {
    const y = py / res
    for (let px = 0; px < res; px++) {
      const x = px / res
      const i = py * res + px

      // Двухступенчатое доменное искажение — то, что превращает
      // равномерный шум в текучие разводы камня
      const q1 = fbm(x + 0.13, y + 0.71, 2, 4, seed)
      const q2 = fbm(x + 5.21, y + 1.33, 2, 4, seed + 37)
      const wx = x + 0.7 * q1
      const wy = y + 0.7 * q2

      const r1 = fbm(wx + 1.7, wy + 9.2, 2, 4, seed + 71)
      const r2 = fbm(wx + 8.3, wy + 2.8, 2, 4, seed + 113)
      const sx = x + 0.5 * r1
      const sy = y + 0.5 * r2

      // Камень: крупные спокойные поля, контраст поднят кривой.
      // Мелкая частота здесь только мешает — камень должен «дышать».
      // Мало октав намеренно: камень должен читаться крупными мягкими
      // полями. Средние частоты превращают его в мятую бумагу.
      const raw = fbm(sx, sy, 2, 3, seed + 211) * 0.7 +
                  fbm(sx, sy, 5, 2, seed + 233) * 0.3
      stone[i] = clamp01(smooth(0.3, 0.72, raw))
      warmth[i] = clamp01(fbm(x + 3.1, y + 6.4, 1, 3, seed + 307) * 1.7 - 0.35)

      // Затвор прожилок: низкочастотное поле, оставляющее половину
      // поверхности спокойной. Без него золото размазывается по всему
      // холсту и выглядит дёшево.
      const gate = smooth(0.46, 0.68, fbm(x + 11.3, y + 4.9, 2, 3, seed + 811))

      // Основная прожилка: узкая полоса ridged-шума → нить, а не мазок
      const rg = 1 - Math.abs(fbm(sx * 1.2, sy * 1.2, 3, 5, seed + 401) * 2 - 1)
      const mainVein = Math.pow(clamp01((rg - 0.8) / 0.2), 1.5)

      // Волосяная прожилка: выше частота, ниже вклад — золотая пыль
      const rh = 1 - Math.abs(fbm(sx * 2.2, sy * 2.2, 6, 4, seed + 907) * 2 - 1)
      const hairVein = Math.pow(clamp01((rh - 0.88) / 0.12), 1.8) * 0.55

      vein[i] = clamp01((mainVein + hairVein) * gate)

      // Тёмные волоски. Свой затвор и низкая частота: при высокой они
      // вырождаются в вермишель по всему полю и читаются как мятая бумага,
      // а не как камень.
      const cgate = smooth(0.5, 0.72, fbm(x + 2.7, y + 8.1, 2, 3, seed + 619))
      const rc = 1 - Math.abs(fbm(sx * 1.5, sy * 1.5, 3, 3, seed + 503) * 2 - 1)
      crack[i] = Math.pow(clamp01((rc - 0.93) / 0.07), 2.4) * cgate

      // Блёстки живут только внутри прожилок
      const sparkle = vnoise(x * 320, y * 320, 320, seed + 601)
      glitter[i] =
        vein[i] > 0.12 ? clamp01((sparkle - 0.7) / 0.3) * vein[i] : 0
    }
  }

  return { stone, warmth, vein, crack, glitter }
}
