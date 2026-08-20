import sharp from 'sharp'
import { mkdir, writeFile, access } from 'node:fs/promises'
import { join } from 'node:path'

/**
 * Вид за окном.
 *
 * Источник — тонмапнутая панорама Poly Haven (CC0), из неё вырезается один
 * сектор и кладётся на плоскость снаружи окна. Плоскость, а не сам HDRI
 * фоном, потому что у неё есть ПАРАЛЛАКС: при движении камеры вид за окном
 * смещается относительно проёма, и окно перестаёт читаться наклейкой.
 *
 * Сектор выбирается НЕ на глаз. Рендер я не вижу, поэтому скрипт перебирает
 * направления по кругу и считает для каждого:
 *   - сколько в нижней половине зелени (хочется парк, а не асфальт)
 *   - есть ли пересвет (солнце в кадре сожжёт вид и выдаст подделку)
 *   - не слишком ли тёмный кусок
 * и берёт лучший. Числа печатаются, решение воспроизводимо.
 */

/**
 * Панорама-источник. Требование к ней жёсткое: НИКАКИХ близких объектов.
 * Задник стоит в 14 метрах, и всё, что было снято в упор, становится на нём
 * великаном — сосна из парка Боргезе выходила двухметровой в обхвате прямо
 * в проёме. Годятся площади, дворы и виды с высоты, где ближайшая застройка
 * в десятках метров.
 */
const CACHE = '.assets-src/vista'
const OUT = 'public/assets/vista'

/**
 * Доля ширины панорамы = ширина сектора. 1/2 это 180°.
 *
 * Начиналось с 1/5 (72°) под плоский задник, и с близкой камеры угла
 * не хватало: через проём видно шире, чем плоскость, и по краям проступал
 * фон. Задник стал цилиндрическим, и сектор расширен до половины панорамы —
 * тогда края не всплывают ни при каком ракурсе свободного облёта.
 */
const SECTOR = 1 / 3
/**
 * Полоса по вертикали. Смещена НИЖЕ горизонта: комната на втором этаже,
 * и в окно смотрят немного вниз, во двор. Земля под ногами снимающего
 * при этом всё равно не попадает — она в самом низу панорамы.
 */
const BAND = [0.32, 0.66] as const

interface Candidate {
  x: number
  green: number
  burn: number
  lum: number
  /** Признак близкого объекта: тёмные колонки во всю высоту */
  near: number
  /** Насколько открыт ЦЕНТР сектора — то, что окажется прямо в проёме */
  open: number
  score: number
}

/** Скачивает тонмапнутую панораму Poly Haven и кладёт в кэш. */
async function fetchPanorama(id: string): Promise<string> {
  await mkdir(CACHE, { recursive: true })
  const path = join(CACHE, `${id}.jpg`)
  try {
    await access(path)
    return path
  } catch {
    // качаем
  }
  const files = (await (
    await fetch(`https://api.polyhaven.com/files/${id}`)
  ).json()) as { tonemapped?: { url: string } }
  const url = files.tonemapped?.url
  if (!url) throw new Error(`у ${id} нет тонмапнутой панорамы`)
  console.log(`  качаю ${id}…`)
  const buf = Buffer.from(await (await fetch(url)).arrayBuffer())
  await writeFile(path, buf)
  return path
}

async function main() {
  await mkdir(OUT, { recursive: true })

  // `pnpm vista <id> [--sector=<градусы>]`
  const args = process.argv.slice(2)
  const id = args.find((a) => !a.startsWith('--')) ?? 'borghese_gardens'
  const forced = args
    .find((a) => a.startsWith('--sector='))
    ?.split('=')[1]
  const SRC = await fetchPanorama(id)

  const meta = await sharp(SRC).metadata()
  const W = meta.width!
  const H = meta.height!

  // Анализ на уменьшенной копии — полноразмерная панорама 8192×4096
  const aW = 2048
  const aH = 1024
  const { data } = await sharp(SRC)
    .resize(aW, aH)
    .raw()
    .toBuffer({ resolveWithObject: true })

  const y0 = Math.round(aH * BAND[0])
  const y1 = Math.round(aH * BAND[1])
  const secW = Math.round(aW * SECTOR)

  // Кандидаты берутся только те, что НЕ пересекают шов панорамы. Склейка
  // через шов — лишний код ради пары градусов обзора, а панорама парка
  // однородна: соседний сектор ничем не хуже
  const cands: Candidate[] = []
  const steps = 24
  const maxStart = aW - secW
  for (let s = 0; s < steps; s++) {
    const x0 = Math.round((s / steps) * maxStart)
    let green = 0
    let burn = 0
    let lum = 0
    let n = 0
    // Центральная пятая часть сектора смотрит прямо в окно. Там нужен
    // простор, а не ствол в упор: близкий объект на заднике всегда
    // оказывается великаном, потому что задник стоит далеко
    let open = 0
    let openN = 0
    const cx0 = x0 + secW * 0.4
    const cx1 = x0 + secW * 0.6
    for (let y = y0; y < y1; y += 2) {
      for (let dx = 0; dx < secW; dx += 2) {
        const x = x0 + dx
        const i = (y * aW + x) * 3
        const r = data[i]!
        const g = data[i + 1]!
        const b = data[i + 2]!
        const l = (r * 0.299 + g * 0.587 + b * 0.114) / 255
        // «Зелень» ниже линии горизонта: там должна быть листва, не небо
        if (y > aH * 0.5) green += (g - (r + b) / 2) / 255
        if (l > 0.97) burn++
        lum += l
        n++
        if (x >= cx0 && x <= cx1) {
          open += l
          openN++
        }
      }
    }
    green /= n
    burn /= n
    lum /= n
    open = openN ? open / openN : 0

    // Близкий объект — это столб тёмных колонок во всю высоту выреза.
    // Ствол в упор выглядит именно так, и на заднике он станет великаном.
    // Считаем по столбцам и штрафуем сильнее ближе к центру сектора
    const colMean: number[] = []
    for (let dx = 0; dx < secW; dx += 2) {
      let acc = 0
      let cnt = 0
      for (let y = y0; y < y1; y += 4) {
        const i = (y * aW + (x0 + dx)) * 3
        acc += (data[i]! * 0.299 + data[i + 1]! * 0.587 + data[i + 2]! * 0.114) / 255
        cnt++
      }
      colMean.push(acc / cnt)
    }
    const sorted = [...colMean].sort((a, b) => a - b)
    const median = sorted[Math.floor(sorted.length / 2)]!
    let near = 0
    for (let c = 0; c < colMean.length; c++) {
      if (colMean[c]! < median * 0.62) {
        // вес: 1 в середине сектора, 0.25 по краям
        const t = Math.abs(c / colMean.length - 0.5) * 2
        near += 1 - t * 0.75
      }
    }
    near /= colMean.length
    // Пересвет штрафуется жёстко: солнце в проёме убивает вид целиком
    const score =
      green * 4 - burn * 14 - Math.abs(lum - 0.55) * 1.2 + open * 1.5 - near * 9
    cands.push({ x: x0 / aW, green, burn, lum, open, near, score })
  }

  cands.sort((a, b) => b.score - a.score)
  for (const c of cands.slice(0, 3)) {
    console.log(
      `  сектор ${(c.x * 360).toFixed(0)}°  зелень ${c.green.toFixed(3)}` +
        `  пересвет ${(c.burn * 100).toFixed(1)}%  яркость ${c.lum.toFixed(2)}` +
        `  центр ${c.open.toFixed(2)}  близкое ${c.near.toFixed(2)}` +
        `  → ${c.score.toFixed(3)}`,
    )
  }

  // Ручной выбор перебивает автоматический: числа числами, а смотрит
  // на результат всё равно человек
  const best =
    forced !== undefined
      ? { ...cands[0]!, x: (Number(forced) % 360) / 360 }
      : cands[0]!
  const width = Math.round(W * SECTOR)
  const height = Math.round(H * (BAND[1] - BAND[0]))
  const left = Math.min(Math.round(best.x * W), W - width)
  const top = Math.round(H * BAND[0])

  await sharp(SRC)
    .extract({ left, top, width, height })
    // 3072 по ширине: сектор стал вдвое шире, и на 2048 деталей
    // в проёме уже не хватало
    .resize(3072, Math.round((3072 / width) * height))
    // Лёгкая дымка: воздух между окном и парком есть всегда, а резкий
    // задник перетягивает внимание со стены
    .blur(1.2)
    .modulate({ brightness: 1.04, saturation: 0.92 })
    .webp({ quality: 86 })
    .toFile(`${OUT}/view.webp`)

  console.log(
    `✅ вид за окном: ${id}, сектор ${(best.x * 360).toFixed(0)}°` +
      (forced !== undefined ? ' (задан вручную)' : ''),
  )
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
