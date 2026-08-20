/** Предпросмотр в цвете: 3×3 тайла готового albedo. */
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'

const T = 340
for (const id of ['lino', 'foglia', 'damasco', 'marmo']) {
  await mkdir('.assets-src/preview', { recursive: true })
  const tile = await sharp(`public/assets/wallpaper/${id}/albedo.webp`)
    .resize(T, T)
    .png()
    .toBuffer()
  const tiles = []
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < 3; x++) tiles.push({ input: tile, top: y * T, left: x * T })
  await sharp({ create: { width: T * 3, height: T * 3, channels: 3, background: '#000' } })
    .composite(tiles)
    .png()
    .toFile(`.assets-src/preview/color-${id}.png`)
  console.log(`  color-${id}.png`)
}
