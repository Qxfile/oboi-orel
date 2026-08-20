import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'

/**
 * Штукатурка для стен и потолка.
 *
 * Цвет из карты НЕ берём: тон стены задаётся в коде, а от текстуры нужна
 * только неровность — зерно нормали и разброс шероховатости. Иначе стена
 * получает чужой оттенок, и подобрать палитру комнаты становится нельзя.
 *
 * Нормаль дополнительно ослабляется: у крашеной стены рельеф едва заметен,
 * а полная сила карты превращает её в шубу.
 */

const SRC = '.assets-src/plaster/PaintedPlaster017_1K-JPG'
const OUT = 'public/assets/plaster'
const RES = 1024
const NORMAL_SOFT = 0.45

async function main() {
  await mkdir(OUT, { recursive: true })

  const { data, info } = await sharp(`${SRC}_NormalGL.jpg`)
    .resize(RES, RES)
    .raw()
    .toBuffer({ resolveWithObject: true })

  const n = info.width * info.height
  const out = Buffer.alloc(n * 3)
  for (let i = 0; i < n; i++) {
    // Тянем нормаль к плоской (128, 128, 255)
    out[i * 3] = Math.round(128 + (data[i * 3]! - 128) * NORMAL_SOFT)
    out[i * 3 + 1] = Math.round(128 + (data[i * 3 + 1]! - 128) * NORMAL_SOFT)
    out[i * 3 + 2] = Math.round(255 - (255 - data[i * 3 + 2]!) * NORMAL_SOFT)
  }

  await Promise.all([
    sharp(out, { raw: { width: RES, height: RES, channels: 3 } })
      .webp({ quality: 90, effort: 5 })
      .toFile(`${OUT}/normal.webp`),
    sharp(`${SRC}_Roughness.jpg`)
      .resize(RES, RES)
      // Разброс шероховатости сужаем: пятнистая стена читается грязью
      .linear(0.35, 255 * 0.62)
      .webp({ quality: 88 })
      .toFile(`${OUT}/roughness.webp`),
  ])

  console.log('✅ штукатурка готова')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
