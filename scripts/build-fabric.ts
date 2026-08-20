import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'

/**
 * Ткань шторы. Цвет из карты не берём — только плетение и шероховатость,
 * тон задаётся в коде. Так штору можно перекрасить одной строкой, не трогая
 * ассеты, а фактура остаётся.
 */
const SRC = '.assets-src/fabric/Fabric030_1K-JPG'
const OUT = 'public/assets/fabric'
const RES = 1024

async function main() {
  await mkdir(OUT, { recursive: true })
  await Promise.all([
    // Альбедо в серое: цвет придёт множителем из материала
    sharp(`${SRC}_Color.jpg`)
      .resize(RES, RES)
      .grayscale()
      .linear(0.5, 255 * 0.42)
      .webp({ quality: 88 })
      .toFile(`${OUT}/albedo.webp`),
    sharp(`${SRC}_NormalGL.jpg`)
      .resize(RES, RES)
      .webp({ quality: 90, effort: 5 })
      .toFile(`${OUT}/normal.webp`),
    sharp(`${SRC}_Roughness.jpg`)
      .resize(RES, RES)
      .webp({ quality: 88 })
      .toFile(`${OUT}/roughness.webp`),
  ])
  console.log('✅ ткань готова')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
