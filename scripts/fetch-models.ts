import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/**
 * Загрузка CC0-моделей с Poly Haven.
 *
 * ЛОВУШКА, на которую уже наступали: текстуры моделей лежат НЕ рядом с gltf.
 * Собирать путь руками нельзя — только брать url из поля include в ответе API,
 * иначе получаешь 404 на каждую карту.
 *
 * `pnpm models coffee_table_round_01 potted_plant_04`
 */

const OUT = 'public/assets/models'

interface FileEntry {
  url: string
  include?: Record<string, { url: string }>
}

async function get(url: string): Promise<Response> {
  const r = await fetch(url)
  if (!r.ok) throw new Error(`${r.status} ${url}`)
  return r
}

async function save(url: string, path: string) {
  const buf = Buffer.from(await (await get(url)).arrayBuffer())
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, buf)
  return buf.length
}

async function fetchModel(id: string) {
  const files = (await (await get(`https://api.polyhaven.com/files/${id}`)).json()) as {
    gltf?: Record<string, Record<string, FileEntry>>
  }
  const entry = files.gltf?.['1k']?.['gltf']
  if (!entry) throw new Error(`нет gltf 1k у ${id}`)

  const dir = join(OUT, id)
  let total = await save(entry.url, join(dir, `${id}_1k.gltf`))
  for (const [rel, f] of Object.entries(entry.include ?? {})) {
    total += await save(f.url, join(dir, rel))
  }
  console.log(`  ✅ ${id} — ${(total / 1024 / 1024).toFixed(1)} МБ`)
}

async function main() {
  const ids = process.argv.slice(2)
  if (!ids.length) {
    console.error('нужен хотя бы один id модели')
    process.exit(1)
  }
  for (const id of ids) await fetchModel(id)
}

main().catch((e) => {
  console.error(e)
  process.exit(1)
})
