import * as THREE from 'three'
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js'
import { buildRoom, ROOM } from './room'
import type { Room } from './room'
import { createLighting } from './lighting'
import type { Lighting } from './lighting'
import { createDebugPanel } from './debug'
import { createWall, PAPER, PAPER_DEFAULTS } from './wall'
import type { Wall, PaperParams } from './wall'
import { loadWallpaper, fitRepeat } from './materials'
import type { WallpaperMaterial } from './materials'
import { site } from '../site.config'
import {
  PASTE,
  SUNSET,
  MACRO,
  COLLECTION_KEYS,
  track,
  collectionMix,
} from '../core/timeline'

export interface Stage {
  /** Прогресс сцены 0..1 — сюда приходит скролл */
  setProgress(p: number): void
  /** Показать/скрыть canvas */
  setActive(active: boolean): void
  ready: Promise<void>
}

/** Ключевой кадр камеры. Позиция и точка взгляда — в метрах сцены. */
export interface CamKey {
  at: number
  pos: [number, number, number]
  look: [number, number, number]
  fov: number
}

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)

/** Позиция камеры на произвольном прогрессе: поиск сегмента + сглаженный лерп. */
function sampleCam(
  keys: CamKey[],
  p: number,
  outPos: THREE.Vector3,
  outLook: THREE.Vector3,
): number {
  let i = 0
  while (i < keys.length - 2 && p > keys[i + 1]!.at) i++
  const a = keys[i]!
  const b = keys[i + 1]!
  const span = b.at - a.at
  const k = easeInOut(span > 0 ? Math.min(1, Math.max(0, (p - a.at) / span)) : 0)
  outPos.set(
    a.pos[0] + (b.pos[0] - a.pos[0]) * k,
    a.pos[1] + (b.pos[1] - a.pos[1]) * k,
    a.pos[2] + (b.pos[2] - a.pos[2]) * k,
  )
  outLook.set(
    a.look[0] + (b.look[0] - a.look[0]) * k,
    a.look[1] + (b.look[1] - a.look[1]) * k,
    a.look[2] + (b.look[2] - a.look[2]) * k,
  )
  return a.fov + (b.fov - a.fov) * k
}

export interface StageOptions {
  /** Прогресс загрузки ассетов сцены, 0..1 — уходит в прелоадер */
  onProgress?: (value: number) => void
}

export function createStage(
  canvas: HTMLCanvasElement,
  options: StageOptions = {},
): Stage {
  const manager = new THREE.LoadingManager()
  if (options.onProgress) {
    const cb = options.onProgress
    manager.onProgress = (_url, loaded, total) => cb(total ? loaded / total : 0)
  }

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance',
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(window.innerWidth, window.innerHeight)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()

  const camera = new THREE.PerspectiveCamera(
    40,
    window.innerWidth / window.innerHeight,
    0.05,
    60,
  )

  const room: Room = buildRoom(manager)
  scene.add(room.group)

  const lighting: Lighting = createLighting(scene, renderer, room, manager)

  // ── Обои ──────────────────────────────────────────────
  const papers: WallpaperMaterial[] = site.collections.map((c) =>
    loadWallpaper(c.id, manager),
  )
  // Высота берётся оклеиваемая, а не полная: полотно сидит между плинтусом
  // и карнизом, и от полной высоты раппорт сжался бы на 9%
  for (const p of papers) fitRepeat(p, ROOM.width, PAPER.height)

  // Оклейка живёт отдельным слоем поверх штукатурки: голая стена остаётся
  // под ним и видна, пока полосы не легли
  const wall: Wall = createWall(papers)
  scene.add(wall.group)

  // Стартовая коллекция ставится явно: полотно и рулон собираются с картами
  // первой коллекции в списке, а клеят стену не ею. Без этой строки первый
  // кадр раскатки успевает мелькнуть чужой бумагой
  wall.setCollection(COLLECTION_KEYS[0]!.index)

  // Поверхность обоев: рельеф, порог блеска, сглаживание. Крутится в панели,
  // потому что довожу это не я — рендер вижу только пользователь
  const paper: PaperParams = { ...PAPER_DEFAULTS }
  wall.setPaper(paper)

  // ── Камера: ключевые кадры по актам ───────────────────
  // Все числа прогресса — из core/timeline.ts, там же карта актов.
  // Камера почти не наезжает до самого макро-акта: наезд съедает стену,
  // а нам нужно, чтобы зритель видел комнату, а не фрагмент.
  const CAM_KEYS: CamKey[] = [
    // общий план от правого угла: в кадре и окно, и главная стена
    { at: 0.0, pos: [2.15, 1.74, 2.85], look: [-0.55, 1.42, -3.1], fov: 40 },
    { at: 0.61, pos: [1.5, 1.68, 2.6], look: [-0.3, 1.42, -3.1], fov: 39 },
    // вечер: чуть ближе и ровнее, но стена всё ещё видна почти целиком
    { at: 0.81, pos: [0.5, 1.6, 2.15], look: [0.05, 1.44, -3.1], fov: 37 },
    { at: 0.92, pos: [0.32, 1.5, 1.1], look: [0.34, 1.45, -3.1], fov: 33 },
    // Макро: единственный по-настоящему близкий кадр. Он не статичный —
    // камера подъезжает и дальше едет ВДОЛЬ стены. Неподвижный кадр
    // вплотную к поверхности зрителю нечем читать: он не понимает
    // ни масштаба, ни того, куда смотреть.
    // Направление проезда — СПРАВА НАЛЕВО, и весь он смещён в ЛЕВУЮ
    // половину стены. Правая половина освещена торшером, кадр там уходил
    // в пересвет; слева свет мягче, и к концу проезда картинка садится
    // в полумрак — так стык с тёмной секцией коллекций перестаёт быть
    // ударом по глазам
    { at: 0.965, pos: [0.18, 1.46, -1.72], look: [0.24, 1.46, -3.1], fov: 26 },
    { at: 1.0, pos: [-0.95, 1.46, -1.72], look: [-0.88, 1.46, -3.1], fov: 26 },
  ]

  const camPos = new THREE.Vector3()
  const camLook = new THREE.Vector3()
  const mouse = { x: 0, y: 0, tx: 0, ty: 0 }
  let progress = 0

  window.addEventListener(
    'pointermove',
    (e) => {
      mouse.tx = (e.clientX / window.innerWidth) * 2 - 1
      mouse.ty = (e.clientY / window.innerHeight) * 2 - 1
    },
    { passive: true },
  )

  // ── Свободная камера ──────────────────────────────────
  // Я не вижу рендер, поэтому кадр ставит пользователь: облетает мышью,
  // жмёт «снять кадр» и присылает мне числа. Иначе подбор ракурса
  // превращается в десятки итераций вслепую.
  const controls = new OrbitControls(camera, renderer.domElement)
  controls.enableDamping = true
  controls.dampingFactor = 0.08
  controls.target.set(0, 1.45, -ROOM.depth / 2)
  controls.enabled = false
  let freeCam = false

  const debug = createDebugPanel({
    params: lighting.params,
    onChange: () => lighting.apply(),
    onTime: (t) => lighting.setTimeOfDay(t),
    onPaste: (w) => {
      debugDrivesPaste = true
      wall.setProgress(w)
    },
    paper,
    onPaper: () => wall.setPaper(paper),
    onFreeCam: (on) => {
      freeCam = on
      controls.enabled = on
      if (on) controls.target.copy(camLook)
    },
    readCamera: () => ({
      pos: [
        +camera.position.x.toFixed(2),
        +camera.position.y.toFixed(2),
        +camera.position.z.toFixed(2),
      ],
      look: [
        +controls.target.x.toFixed(2),
        +controls.target.y.toFixed(2),
        +controls.target.z.toFixed(2),
      ],
      fov: +camera.fov.toFixed(1),
    }),
    setFov: (v) => {
      camera.fov = v
      camera.updateProjectionMatrix()
    },
  })

  let debugDrivesTime = false
  let debugDrivesPaste = false
  window.addEventListener('keydown', (e) => {
    if (e.key === 't' || e.key === 'T') debugDrivesTime = !debugDrivesTime
  })

  function frame() {
    if (freeCam) {
      controls.update()
    } else {
      // Парение камеры за мышью: десять строк, а сцена перестаёт быть
      // картинкой и становится пространством
      mouse.x += (mouse.tx - mouse.x) * 0.045
      mouse.y += (mouse.ty - mouse.y) * 0.045

      const fov = sampleCam(CAM_KEYS, progress, camPos, camLook)
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }

      camera.position.copy(camPos)
      camera.position.x += mouse.x * 0.16
      camera.position.y += -mouse.y * 0.09
      camera.lookAt(camLook)
    }

    wall.update(performance.now() * 0.001)
    debug.setCameraReadout()
    renderer.render(scene, camera)
    requestAnimationFrame(frame)
  }

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  })

  const ready = new Promise<void>((resolve) => {
    manager.onLoad = () => resolve()
  }).then(() => lighting.ready)

  ready.then(() => frame())

  return {
    ready,
    setProgress(p: number) {
      progress = Math.min(1, Math.max(0, p))

      if (!debugDrivesPaste) {
        const paste = track(progress, PASTE.from, PASTE.to)
        wall.setProgress(paste)
        debug.setPasteReadout(paste)
      }

      // ── Акты 2-3: коллекции ─────────────────────────────
      // Стену клеят сразу мрамором: дорогое зритель видит в первом же
      // кадре, где что-то происходит. Потом спуск ко льну и восхождение
      // к тому же мрамору уже на закате. Порядок живёт в core/timeline.ts
      const { from, to, blend } = collectionMix(progress)
      wall.setMix(from, to, blend)
      debug.setCollectionReadout(
        site.collections[from]?.name ?? '—',
        site.collections[to]?.name ?? '—',
        blend,
      )

      // Свет садится на подходе к акту 3 и садится полностью к его концу —
      // синхронно с HTML-палитрой
      if (!debugDrivesTime) {
        const t = track(progress, SUNSET.from, SUNSET.to)
        lighting.setTimeOfDay(t)
        debug.setTimeReadout(t)
      }

      // ── Акт 4: макро ────────────────────────────────────
      // Отдельный касательный луч вдоль стены: без него вечерняя комната
      // на близком плане уходила почти в чёрный. Он же ползёт вбок, и блик
      // едет по золотой прожилке
      lighting.setMacro(track(progress, MACRO.from, MACRO.to))
    },
    setActive(active: boolean) {
      canvas.dataset.active = String(active)
    },
  }
}
