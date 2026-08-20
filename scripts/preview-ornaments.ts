/** Быстрый предпросмотр орнаментов: 3×3 тайла, чтобы видеть стыки и ритм. */
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { mkdir } from 'node:fs/promises'
import { ornamentSvg, type OrnamentKind } from './ornaments'

const OUT = '.assets-src/preview'
const T = 340

async function preview(kind: OrnamentKind) {
  const png = new Resvg(ornamentSvg(kind), {
    fitTo: { mode: 'width', value: T },
    background: 'black',
  })
    .render()
    .asPng()

  const tile = await sharp(png).resize(T, T).png().toBuffer()
  const tiles = []
  for (let y = 0; y < 3; y++)
    for (let x = 0; x < 3; x++) tiles.push({ input: tile, top: y * T, left: x * T })

  await sharp({
    create: { width: T * 3, height: T * 3, channels: 3, background: '#000' },
  })
    .composite(tiles)
    .png()
    .toFile(`${OUT}/${kind}.png`)

  console.log(`  ${kind}.png`)
}

await mkdir(OUT, { recursive: true })
for (const k of ['damask', 'deco', 'botanical'] as OrnamentKind[]) await preview(k)
