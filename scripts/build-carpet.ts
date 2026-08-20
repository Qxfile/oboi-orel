import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'

/** Ковёр под кресло: цвет, нормаль, шероховатость. 1K хватает — он далеко. */
const SRC = '.assets-src/carpet/Carpet016_1K-JPG'
const OUT = 'public/assets/carpet'
const RES = 1024

async function main() {
  await mkdir(OUT, { recursive: true })
  await Promise.all([
    sharp(`${SRC}_Color.jpg`)
      .resize(RES, RES)
      // Ковёр уводится в тёплый песок: он должен поддерживать штору,
      // а не спорить с полом
      .modulate({ saturation: 0.75, brightness: 1.06 })
      .webp({ quality: 88 })
      .toFile(`${OUT}/albedo.webp`),
    sharp(`${SRC}_NormalGL.jpg`).resize(RES, RES).webp({ quality: 90, effort: 5 })
      .toFile(`${OUT}/normal.webp`),
    sharp(`${SRC}_Roughness.jpg`).resize(RES, RES).webp({ quality: 88 })
      .toFile(`${OUT}/roughness.webp`),
  ])
  console.log('✅ ковёр готов')
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
