/**
 * Мобильный набор ассетов — `pnpm mobile`.
 *
 * Зеркалит public/assets в public/assets-sm, ужимая карты. Зачем: полный
 * набор весит 17 МБ, и на реальном 4G это 14–27 секунд до первого кадра
 * сцены. На экране 390 px разницы между 1k и 512 не видно нигде.
 *
 * Обои режутся ВДВОЕ МЕНЬШЕ остальных карт, 2048 → 1024. Они и есть товар,
 * и макро-акт смотрит на них вплотную: там видно и рельеф, и то, как блик
 * идёт по золоту. Экономить на этом — экономить на предмете показа.
 *
 * HDRI не трогается: sharp не умеет Radiance HDR, а перекладывать формат
 * ради 1.4 МБ не стоит того. Вечернее окружение и так ушло в ленивую
 * загрузку, дневное грузится из общей папки — см. scene/lighting.ts.
 *
 * Расширения и имена файлов сохраняются один в один: .gltf ссылается
 * на свои текстуры относительным путём, и подмена .jpg на .webp сломала
 * бы модели.
 */
import fs from 'node:fs/promises'
import path from 'node:path'
import sharp from 'sharp'

const SRC = 'public/assets'
const OUT = 'public/assets-sm'

/**
 * Папки, которых в мобильном наборе нет вовсе. HDRI не режется (sharp
 * не умеет Radiance HDR) и не копируется: класть в репозиторий вторые
 * 2.8 МБ тех же байтов незачем. Свет грузит окружение из основной папки
 * напрямую — см. scene/lighting.ts.
 */
const SKIP = new Set(['hdri'])

/** Максимальная сторона по типу карты */
function limitFor(rel: string): number {
  if (rel.startsWith('wallpaper/')) return 1024
  if (rel.startsWith('vista/')) return 1536
  return 512
}

async function walk(dir: string): Promise<string[]> {
  const out: string[] = []
  for (const e of await fs.readdir(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) out.push(...(await walk(p)))
    else out.push(p)
  }
  return out
}

async function main() {
  await fs.rm(OUT, { recursive: true, force: true })

  const files = await walk(SRC)
  let before = 0
  let after = 0

  for (const file of files) {
    const rel = path.relative(SRC, file)
    const dest = path.join(OUT, rel)

    const top = rel.split(path.sep)[0]!
    if (SKIP.has(top)) continue

    const size = (await fs.stat(file)).size
    before += size

    const ext = path.extname(file).toLowerCase()

    await fs.mkdir(path.dirname(dest), { recursive: true })

    if (!['.webp', '.jpg', '.jpeg'].includes(ext)) {
      await fs.copyFile(file, dest)
      after += size
      continue
    }

    const limit = limitFor(rel.split(path.sep).join('/'))
    const img = sharp(file).resize({
      width: limit,
      height: limit,
      fit: 'inside',
      withoutEnlargement: true,
    })

    // Качество как в основной сборке: на нормалях агрессивное сжатие
    // даёт ступеньки, а они вылезают полосами на близком плане
    const buf =
      ext === '.webp'
        ? await img.webp({ quality: 90, effort: 5 }).toBuffer()
        : await img.jpeg({ quality: 82, mozjpeg: true }).toBuffer()

    await fs.writeFile(dest, buf)
    after += buf.length
  }

  const mb = (n: number) => (n / 1024 / 1024).toFixed(1)
  console.log(`${OUT}: ${mb(before)} МБ → ${mb(after)} МБ`)
}

main()
