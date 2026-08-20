/**
 * Сборка PBR-карт обоев.
 *
 * Настоящие люксовые обои отличаются от фона не столько цветом, сколько
 * БЛЕСКОМ: металлизированный или шелкографический орнамент на матовой основе.
 * Под прямым светом его почти не видно, под касательным — вспыхивает.
 * В PBR это карта roughness, и именно она делает здесь всю работу.
 *
 * Слои:
 *   albedo    = основа (CC0) в цвете фона + орнамент своим цветом
 *   normal    = нормаль основы (CC0) + рельеф орнамента
 *   roughness = фон матовый, орнамент шелковистый    ← ключ
 *   metalness = только под орнаментом, и только у люкса
 *
 * Запуск: pnpm assets
 */
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { ornamentSvg, type OrnamentKind } from './ornaments'
import { marbleFields, fbm } from './marble'

const RES = 2048
const SRC = '.assets-src/wp001a'
const OUT = 'public/assets/wallpaper'

const base = {
  color: `${SRC}/Wallpaper001A_2K-JPG_Color.jpg`,
  normal: `${SRC}/Wallpaper001A_2K-JPG_NormalGL.jpg`,
  rough: `${SRC}/Wallpaper001A_2K-JPG_Roughness.jpg`,
}

interface Recipe {
  id: string
  /** ornament — рисунок из SVG. marble — процедурный камень. */
  type?: 'ornament' | 'marble'
  kind: OrnamentKind
  /** Цвет фона, rgb 0-255 */
  ground: [number, number, number]
  /** Цвет орнамента */
  ink: [number, number, number]
  /** Шероховатость фона и орнамента, 0-1 */
  roughGround: number
  roughInk: number
  /** Металличность орнамента, 0-1. Ноль — обычная печать. */
  metalInk: number
  /** Глубина рельефа орнамента */
  relief: number
  /**
   * Полотно ткани: крупная неровность плетения поверх мелкого зерна основы.
   *
   * Нужна там, где рисунка нет. Мелкое зерно живёт в частотах, которые
   * с общего плана съедает мипмап, и обои без рисунка вырождались в ровную
   * заливку — на стене это читалось как «текстура не загрузилась».
   * `mottle` — облачность полотна (доля яркости), `slub` — глубина слабов,
   * утолщений нити.
   */
  cloth?: { mottle: number; slub: number }
}

const RECIPES: Recipe[] = [
  {
    // Тон СОЗНАТЕЛЬНО глубже штукатурки (0xdcd6ca). Первая версия льна
    // выходила в (219,209,189) — стена в (220,214,202), то есть один
    // и тот же цвет. Полоса, наклеенная на стену того же тона, не видна,
    // и весь первый акт выглядел как оклейка белого белым.
    id: 'lino',
    kind: 'none',
    ground: [166, 152, 130],
    ink: [166, 152, 130],
    roughGround: 0.88,
    roughInk: 0.88,
    metalInk: 0,
    relief: 0,
    cloth: { mottle: 0.055, slub: 0.6 },
  },
  {
    id: 'foglia',
    kind: 'botanical',
    ground: [214, 207, 192],
    ink: [116, 128, 98],
    roughGround: 0.86,
    roughInk: 0.52,
    metalInk: 0,
    relief: 1.1,
  },
  {
    id: 'damasco',
    kind: 'damask',
    ground: [36, 31, 27],
    ink: [199, 164, 104],
    roughGround: 0.87,
    roughInk: 0.22, // ← вот здесь и живёт «дорого»
    metalInk: 0.55,
    relief: 1.6,
  },
  {
    // Мрамор с золотом: та же история, что у дамаска, только резче.
    // Прожилка — металл на матовом камне, под касательным светом вспыхивает.
    id: 'marmo',
    type: 'marble',
    kind: 'none',
    ground: [199, 203, 200],
    ink: [201, 165, 103],
    roughGround: 0.82,
    // 0.24 давало зеркало: вблизи стена слепила бликом. Металлик и при
    // 0.36 остаётся металликом, но перестаёт быть зеркалом
    roughInk: 0.36,
    metalInk: 0.7,
    relief: 1.3,
  },
]

/** Палитра камня, снятая с референса: холодная и тёплая зоны + света и тени. */
const STONE = {
  cool: [193, 198, 196],
  warm: [214, 202, 188],
  light: [238, 235, 229],
  dark: [148, 150, 146],
  gold: [201, 165, 103],
  goldHot: [233, 205, 144],
  crack: [118, 112, 103],
} as const

/** SVG → маска орнамента в raw grayscale */
async function renderMask(kind: OrnamentKind): Promise<Buffer> {
  const svg = ornamentSvg(kind)
  const png = new Resvg(svg, {
    fitTo: { mode: 'width', value: RES },
    background: 'black',
  })
    .render()
    .asPng()

  return sharp(png).resize(RES, RES).greyscale().raw().toBuffer()
}

async function loadGrey(path: string): Promise<Buffer> {
  return sharp(path).resize(RES, RES).greyscale().raw().toBuffer()
}

async function loadRGB(path: string): Promise<Buffer> {
  return sharp(path).resize(RES, RES).removeAlpha().raw().toBuffer()
}

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v)
const idx = (x: number, y: number) => y * RES + x
const wrap = (v: number) => (v + RES) % RES

/**
 * Нормаль из карты высоты. Соболь по обёрнутым координатам — иначе на швах
 * тайла появится ободок, и вся бесшовность пропадёт.
 *
 * Высота принимается ТОЛЬКО в float 0..1, и это не педантизм.
 * Раньше сюда приходил 8-битный буфер, и на близком плане стена шла
 * регулярными полосами: плавный градиент, порезанный на 256 ступеней,
 * превращается в плоские полки со ступеньками между ними, а производная
 * делает из ступенек полосы. Спектр карты показывал пик с периодом
 * ровно 3 пикселя на 22% высокочастотной энергии. В float ступенек нет.
 */
function heightToNormal(height: Float32Array, strength: number) {
  const nx = new Float32Array(RES * RES)
  const ny = new Float32Array(RES * RES)
  for (let y = 0; y < RES; y++) {
    for (let x = 0; x < RES; x++) {
      const l = height[idx(wrap(x - 1), y)]!
      const r = height[idx(wrap(x + 1), y)]!
      const u = height[idx(x, wrap(y - 1))]!
      const d = height[idx(x, wrap(y + 1))]!
      nx[idx(x, y)] = (l - r) * strength
      ny[idx(x, y)] = (u - d) * strength
    }
  }
  return { nx, ny }
}

/**
 * Размытие float-поля по обёрнутым координатам, отдельно по осям.
 * Своё, а не sharp: у sharp размытие идёт по 8-битному буферу, а нам важно
 * не возвращаться в целые числа до самой записи файла.
 */
function blurF(src: Float32Array, sigma: number): Float32Array {
  const radius = Math.max(1, Math.ceil(sigma * 2.5))
  const k = new Float32Array(radius * 2 + 1)
  let sum = 0
  for (let i = -radius; i <= radius; i++) {
    const v = Math.exp(-(i * i) / (2 * sigma * sigma))
    k[i + radius] = v
    sum += v
  }
  for (let i = 0; i < k.length; i++) k[i]! /= sum

  const tmp = new Float32Array(RES * RES)
  const out = new Float32Array(RES * RES)
  for (let y = 0; y < RES; y++) {
    for (let x = 0; x < RES; x++) {
      let acc = 0
      for (let i = -radius; i <= radius; i++) {
        acc += src[idx(wrap(x + i), y)]! * k[i + radius]!
      }
      tmp[idx(x, y)] = acc
    }
  }
  for (let y = 0; y < RES; y++) {
    for (let x = 0; x < RES; x++) {
      let acc = 0
      for (let i = -radius; i <= radius; i++) {
        acc += tmp[idx(x, wrap(y + i))]! * k[i + radius]!
      }
      out[idx(x, y)] = acc
    }
  }
  return out
}

/**
 * Полотно ткани: облачность плюс слабы — утолщения нити по основе и утку.
 *
 * Тайлится потому, что множители координат целые: период решётки шума равен
 * его частоте, и целое число периодов укладывается в тайл без шва.
 *
 * Поле нормируется к ±1, чтобы рецепт задавал амплитуду в понятных долях,
 * а не в единицах шума.
 */
function clothField(): Float32Array {
  const out = new Float32Array(RES * RES)
  let peak = 0
  for (let y = 0; y < RES; y++) {
    for (let x = 0; x < RES; x++) {
      const u = x / RES
      const v = y / RES
      // облачность полотна — низкая частота, единственное, что переживает
      // мипмап на общем плане
      const cloud = fbm(u, v, 5, 4, 11) - 0.5
      // слабы: вытянуты вдоль нити, поэтому шум анизотропный
      const slubH = fbm(u, v * 32, 3, 2, 23) - 0.5
      const slubV = fbm(u * 32, v, 3, 2, 41) - 0.5
      const val = cloud + (slubH + slubV) * 0.45
      out[idx(x, y)] = val
      const a = Math.abs(val)
      if (a > peak) peak = a
    }
  }
  if (peak > 0) for (let i = 0; i < out.length; i++) out[i]! /= peak
  return out
}

async function build(r: Recipe) {
  const dir = join(OUT, r.id)
  await mkdir(dir, { recursive: true })

  const [mask, baseColor, baseNormal, baseRough] = await Promise.all([
    renderMask(r.kind),
    loadRGB(base.color),
    loadRGB(base.normal),
    loadGrey(base.rough),
  ])

  // Рельеф орнамента считаем со смягчённой маски: резкая ступенька даёт
  // пластиковый кант вместо мягкого тиснения. Всё в float — см. комментарий
  // у heightToNormal про полосы от 8-битной высоты
  const maskF = new Float32Array(RES * RES)
  for (let i = 0; i < maskF.length; i++) maskF[i] = mask[i]! / 255
  const softMaskF = blurF(maskF, 1.6)

  const orn = heightToNormal(softMaskF, r.relief * 3.2)

  // Ткань: тот же приём, что у орнамента — поле высот и нормаль из него
  const cloth = r.cloth ? clothField() : null
  const clothN = cloth
    ? heightToNormal(blurF(cloth, 1.1), r.cloth!.slub * 3.2)
    : null

  const n = RES * RES
  const albedo = Buffer.alloc(n * 3)
  const normal = Buffer.alloc(n * 3)
  const rough = Buffer.alloc(n)
  const metal = Buffer.alloc(n)

  for (let i = 0; i < n; i++) {
    const m = mask[i]! / 255
    const soft = softMaskF[i]!

    // --- albedo: яркость основы модулирует оба цвета, фактура остаётся видна
    const lum =
      (baseColor[i * 3]! * 0.299 +
        baseColor[i * 3 + 1]! * 0.587 +
        baseColor[i * 3 + 2]! * 0.114) /
      255
    // Облачность полотна модулирует ту же яркость, что и фактура основы
    const cl = cloth ? cloth[i]! : 0
    const shade = (0.72 + lum * 0.42) * (1 + cl * (r.cloth?.mottle ?? 0))
    for (let c = 0; c < 3; c++) {
      const g = r.ground[c]! * shade
      const k = r.ink[c]! * shade
      albedo[i * 3 + c] = clamp(Math.round(g + (k - g) * m), 0, 255)
    }

    // --- normal: складываем производные основы и орнамента, потом нормируем
    const bx = (baseNormal[i * 3]! / 255) * 2 - 1
    const by = (baseNormal[i * 3 + 1]! / 255) * 2 - 1
    let vx = bx + orn.nx[i]! + (clothN ? clothN.nx[i]! : 0)
    let vy = by + orn.ny[i]! + (clothN ? clothN.ny[i]! : 0)
    const len2 = vx * vx + vy * vy
    if (len2 > 0.96) {
      const s = Math.sqrt(0.96 / len2)
      vx *= s
      vy *= s
    }
    const vz = Math.sqrt(Math.max(0.04, 1 - vx * vx - vy * vy))
    normal[i * 3] = Math.round((vx * 0.5 + 0.5) * 255)
    normal[i * 3 + 1] = Math.round((vy * 0.5 + 0.5) * 255)
    normal[i * 3 + 2] = Math.round((vz * 0.5 + 0.5) * 255)

    // --- roughness: главный носитель «дороговизны»
    const variation = (baseRough[i]! / 255 - 0.5) * 0.14 + cl * 0.05
    const target = r.roughGround + (r.roughInk - r.roughGround) * m
    rough[i] = clamp(Math.round((target + variation) * 255), 0, 255)

    // --- metalness: только под орнаментом, по смягчённой маске
    metal[i] = clamp(Math.round(r.metalInk * soft * 255), 0, 255)
  }

  const raw3 = { raw: { width: RES, height: RES, channels: 3 as const } }
  const raw1 = { raw: { width: RES, height: RES, channels: 1 as const } }

  await Promise.all([
    sharp(albedo, raw3).webp({ quality: 92 }).toFile(join(dir, 'albedo.webp')),
    // нормаль чуть выше по качеству: артефакты сжатия читаются как рябь на свету
    sharp(normal, raw3)
      .webp({ quality: 90, effort: 5 })
      .toFile(join(dir, 'normal.webp')),
    sharp(rough, raw1).webp({ quality: 90 }).toFile(join(dir, 'roughness.webp')),
    r.metalInk > 0
      ? sharp(metal, raw1).webp({ quality: 90 }).toFile(join(dir, 'metalness.webp'))
      : Promise.resolve(null),
  ])

  // превью орнамента 4×4 тайла — служебное, живёт вне public/
  if (r.kind !== 'none') {
    await mkdir('.assets-src/preview', { recursive: true })
    const t = await sharp(mask, raw1).resize(256, 256).png().toBuffer()
    const canvas = sharp({
      create: { width: 1024, height: 1024, channels: 3, background: '#000' },
    })
    const tiles = []
    for (let y = 0; y < 4; y++)
      for (let x = 0; x < 4; x++) tiles.push({ input: t, top: y * 256, left: x * 256 })
    await canvas
      .composite(tiles)
      .png()
      .toFile(join('.assets-src/preview', `tiling-${r.id}.png`))
  }

  console.log(`  ✅ ${r.id}`)
}


/**
 * Мрамор. Карты считаются напрямую из полей шума, без маски-орнамента.
 * Нормаль основы подмешивается слабо: обои под мрамор — всё-таки бумага,
 * и без зерна поверхность выглядит пластиковой.
 */
async function buildMarble(r: Recipe) {
  const dir = join(OUT, r.id)
  await mkdir(dir, { recursive: true })

  const f = marbleFields(RES)
  const baseNormal = await loadRGB(base.normal)

  const n = RES * RES
  const albedo = Buffer.alloc(n * 3)
  const normal = Buffer.alloc(n * 3)
  const rough = Buffer.alloc(n)
  const metal = Buffer.alloc(n)

  // Рельеф: прожилка чуть приподнята, трещина утоплена.
  //
  // Амплитуды и сила нормали снижены после приёмки: на первой версии
  // (0.18/0.42/0.3 при strength = relief * 4.5) карта нормалей уходила
  // к наклонам под 70°, и вблизи стена рябила муаром и слепила бликом.
  // Мрамор — полированный камень, у него почти нет геометрического рельефа:
  // прожилка читается цветом и блеском, а не горой.
  const height = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    height[i] = 0.5 + f.stone[i]! * 0.11 + f.vein[i]! * 0.26 - f.crack[i]! * 0.19
  }
  // Размытие в float: детали в один-два тексела всё равно не выживают
  // ни в одном фильтре и дают только шум по блику
  const soft = blurF(height, 1.3)
  // Сила поднята с 1.6 до 15: без ступенчатого шума собственный рельеф
  // прожилок оказался почти нулевым — то, что раньше читалось фактурой,
  // и было артефактом квантования. Частоты здесь низкие (прожилка идёт
  // десятками текселей), поэтому усиление безопасно: полос оно не вернёт
  const orn = heightToNormal(soft, r.relief * 15)

  const mix = (a: readonly number[], b: readonly number[], t: number, c: number) =>
    a[c]! + (b[c]! - a[c]!) * t

  for (let i = 0; i < n; i++) {
    const stone = f.stone[i]!
    const warm = f.warmth[i]!
    const vein = f.vein[i]!
    const crack = f.crack[i]!
    const glit = f.glitter[i]!

    for (let c = 0; c < 3; c++) {
      // основа: холодная ↔ тёплая зона
      let v = mix(STONE.cool, STONE.warm, warm, c)
      // облачность: к светам вверх, к теням вниз
      v = stone > 0.5
        ? v + (STONE.light[c]! - v) * (stone - 0.5) * 1.5
        : v + (STONE.dark[c]! - v) * (0.5 - stone) * 1.2
      // тёмные волоски
      v = v + (STONE.crack[c]! - v) * crack * 0.62
      // золото и блёстки поверх всего
      v = v + (STONE.gold[c]! - v) * vein
      v = v + (STONE.goldHot[c]! - v) * glit * 0.8
      albedo[i * 3 + c] = clamp(Math.round(v), 0, 255)
    }

    // нормаль: зерно бумаги слабо, рельеф прожилок сильно
    const bx = ((baseNormal[i * 3]! / 255) * 2 - 1) * 0.35
    const by = ((baseNormal[i * 3 + 1]! / 255) * 2 - 1) * 0.35
    let vx = bx + orn.nx[i]!
    let vy = by + orn.ny[i]!
    // Потолок наклона: 0.30 по длине даёт около 33°. Прежние 0.96 — это
    // почти 80°, то есть смятая фольга вместо полированного камня
    const len2 = vx * vx + vy * vy
    if (len2 > 0.3) {
      const s2 = Math.sqrt(0.3 / len2)
      vx *= s2
      vy *= s2
    }
    const vz = Math.sqrt(Math.max(0.04, 1 - vx * vx - vy * vy))
    normal[i * 3] = Math.round((vx * 0.5 + 0.5) * 255)
    normal[i * 3 + 1] = Math.round((vy * 0.5 + 0.5) * 255)
    normal[i * 3 + 2] = Math.round((vz * 0.5 + 0.5) * 255)

    // roughness: камень матовый, прожилка глянцевая, блёстка зеркальная
    let rg = r.roughGround + (stone - 0.5) * 0.1
    rg = rg + (r.roughInk - rg) * vein
    // Блёстка размером в тексел — главный источник ряби на близком плане:
    // зеркальная точка не переживает ни один фильтр. Оставляем её как
    // подсветку прожилки, но зеркалом больше не делаем
    rg = rg + (0.3 - rg) * glit * 0.6
    rough[i] = clamp(Math.round(rg * 255), 0, 255)

    // metalness только в золоте
    metal[i] = clamp(
      Math.round((vein * r.metalInk + glit * 0.15) * 255),
      0,
      255,
    )
  }

  const raw3 = { raw: { width: RES, height: RES, channels: 3 as const } }
  const raw1 = { raw: { width: RES, height: RES, channels: 1 as const } }

  await Promise.all([
    sharp(albedo, raw3).webp({ quality: 92 }).toFile(join(dir, 'albedo.webp')),
    sharp(normal, raw3).webp({ quality: 90, effort: 5 }).toFile(join(dir, 'normal.webp')),
    sharp(rough, raw1).webp({ quality: 90 }).toFile(join(dir, 'roughness.webp')),
    sharp(metal, raw1).webp({ quality: 90 }).toFile(join(dir, 'metalness.webp')),
  ])

  console.log(`  ✅ ${r.id} (мрамор)`)
}

async function main() {
  // Фильтр по id: пересобирать все четыре коллекции ради правки одной —
  // несколько минут впустую. `pnpm assets marmo`
  const only = process.argv.slice(2).filter((a) => !a.startsWith('-'))
  const recipes = only.length
    ? RECIPES.filter((r) => only.includes(r.id))
    : RECIPES

  console.log(`Сборка текстур ${RES}×${RES}`)
  for (const r of recipes) {
    if (r.type === 'marble') await buildMarble(r)
    else await build(r)
  }
  await writeFile(
    join(OUT, 'CREDITS.txt'),
    'Основа: ambientCG Wallpaper001A (CC0).\nОрнамент: сгенерирован scripts/ornaments.ts.\n',
  )
  console.log('готово')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
