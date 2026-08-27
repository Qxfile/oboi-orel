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
import { track, collectionMix, anchorProgress } from '../core/timeline'
import type { Timeline } from '../core/timeline'
import { viewport, onViewportChange } from '../core/viewport'
import { frameKind, tier, isTouch } from '../core/profile'
import type { FrameKind } from '../core/profile'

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
  /** Карта скролла: у ландшафта и портрета она своя */
  timeline: Timeline
  /** Прогресс загрузки ассетов сцены, 0..1 — уходит в прелоадер */
  onProgress?: (value: number) => void
}

export function createStage(
  canvas: HTMLCanvasElement,
  options: StageOptions,
): Stage {
  const { timeline } = options
  const manager = new THREE.LoadingManager()
  if (options.onProgress) {
    const cb = options.onProgress
    manager.onProgress = (_url, loaded, total) => cb(total ? loaded / total : 0)
  }

  // Бюджет рендера считается по ЖЕЛЕЗУ, а не по пропорции кадра. Это
  // не педантизм: узкое окно на десктопе обязано давать портретный кадр
  // в ПОЛНОМ качестве, иначе портретные кадры подбирались бы по урезанной
  // картинке — с другими тенями и другим разрешением, чем увидит зритель.
  const lite = tier() === 'lite'

  const renderer = new THREE.WebGLRenderer({
    canvas,
    // MSAA на мобильном GPU дорог по пропускной способности
    antialias: !lite,
    powerPreference: 'high-performance',
  })
  // 1.5 вместо 2: у телефона DPR обычно 3, и прежний кап гнал бы рендер
  // в 780×1688 ≈ 1.3 Мпикс — полноценный 1080p на мобильном чипе
  const maxDpr = lite ? 1.5 : 2
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr))
  renderer.setSize(viewport().width, viewport().height)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.05
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap

  const scene = new THREE.Scene()

  const camera = new THREE.PerspectiveCamera(40, viewport().aspect, 0.05, 60)

  const room: Room = buildRoom(manager)
  scene.add(room.group)

  const lighting: Lighting = createLighting(scene, renderer, room, manager, lite)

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
  wall.setCollection(timeline.collections[0]!.index)

  // Поверхность обоев: рельеф, порог блеска, сглаживание. Крутится в панели,
  // потому что довожу это не я — рендер вижу только пользователь
  const paper: PaperParams = { ...PAPER_DEFAULTS }
  wall.setPaper(paper)

  // ── Камера: ключевые кадры по актам ───────────────────
  // Кадры привязаны к АКТАМ, а не к абсолютным долям прогресса: доля
  // считается из высот акта в core/timeline.ts. Поменялась длина акта —
  // облёт поехал за ней сам, пересчитывать руками нечего.
  //
  // Наборов два, и это не «мобильная адаптация», а вторая режиссура.
  // Причина геометрическая. При aspect 0.462 (телефон в портрете) кадр
  // существующей камеры сужается с 8.47 м до 2.2 м — две полосы из шести.
  // И это не чинится настройками: чтобы увидеть стену 6.4 м при такой
  // пропорции, нужен кадр высотой 13.85 м при ЛЮБОМ расстоянии, а даже
  // при вертикальном FOV 90° камеру пришлось бы отодвинуть на 6.9 м —
  // комната 6.2 м глубиной. Ширина в портрете жёстко равна высоте кадра,
  // умноженной на пропорцию, поэтому выбор всегда один: либо вся высота
  // стены и полторы полосы, либо ширина ценой обрезанных карниза и
  // плинтуса. Значит, стена берётся не шириной, а ДВИЖЕНИЕМ.
  interface CamAnchor {
    act: 1 | 2 | 3 | 4
    t: number
    pos: [number, number, number]
    look: [number, number, number]
    fov: number
  }

  // Ландшафт. Числа — те же, что были выставлены руками; здесь они просто
  // переписаны в якорях. Камера почти не наезжает до самого макро-акта:
  // наезд съедает стену, а нужно, чтобы зритель видел комнату.
  const LANDSCAPE: CamAnchor[] = [
    // общий план от правого угла: в кадре и окно, и главная стена
    { act: 1, t: 0, pos: [2.15, 1.74, 2.85], look: [-0.55, 1.42, -3.1], fov: 40 },
    { act: 1, t: 0.991, pos: [1.5, 1.68, 2.6], look: [-0.3, 1.42, -3.1], fov: 39 },
    // вечер: чуть ближе и ровнее, но стена всё ещё видна почти целиком
    { act: 3, t: 0.012, pos: [0.5, 1.6, 2.15], look: [0.05, 1.44, -3.1], fov: 37 },
    { act: 3, t: 0.584, pos: [0.32, 1.5, 1.1], look: [0.34, 1.45, -3.1], fov: 33 },
    // Макро: единственный по-настоящему близкий кадр. Он не статичный —
    // камера подъезжает и дальше едет ВДОЛЬ стены. Неподвижный кадр
    // вплотную к поверхности зрителю нечем читать: он не понимает
    // ни масштаба, ни того, куда смотреть.
    // Направление проезда — СПРАВА НАЛЕВО, и весь он смещён в ЛЕВУЮ
    // половину стены. Правая половина освещена торшером, кадр там уходил
    // в пересвет; слева свет мягче, и к концу проезда картинка садится
    // в полумрак — так стык с тёмной секцией коллекций перестаёт быть
    // ударом по глазам
    { act: 3, t: 0.818, pos: [0.18, 1.46, -1.72], look: [0.24, 1.46, -3.1], fov: 26 },
    { act: 3, t: 1, pos: [-0.95, 1.46, -1.72], look: [-0.88, 1.46, -3.1], fov: 26 },
  ]

  // ЧЕРНОВИК портретной режиссуры. Числа выведены расчётом от геометрии
  // комнаты, глазами их не видели — доводит пользователь через панель
  // отладки в узком окне браузера (клавиша D, «снять кадр»).
  //
  // Замысел по актам:
  //   1  общий план ЛЕВОЙ части стены — оклейка идёт слева направо
  //      (stripX = -W/2 + stripW*(i+0.5)), и смотреть надо туда, откуда
  //      она начинается. Камера стоит спокойно весь акт
  //   2  ПРОЕЗД вправо: масштаба «одна стена» в узком кадре нет, его даёт
  //      движение. Проезд занимает акт до начала заката, дальше камера
  //      уже стоит
  //   3  ПОКОЙ. Едет только свет. Если под закатом камера ещё и движется,
  //      зритель спишет изменение картинки на движение, а не на то, что
  //      начали работать roughness и metalness — то есть на весь смысл акта
  //   4  макро, как на десктопе: справа налево по левой половине стены
  //
  // ВАЖНО при доводке: подписи актов на портрете живут в НИЖНЕЙ ТРЕТИ
  // экрана. Низ каждого кадра обязан быть спокойным — пол, полумрак.
  const PORTRAIT: CamAnchor[] = [
    { act: 1, t: 0, pos: [-1.15, 1.62, 2.7], look: [-1.55, 1.52, -3.1], fov: 54 },
    // тот же кадр: акт 1 стоит на месте, движется только раскатка
    { act: 2, t: 0, pos: [-1.15, 1.62, 2.7], look: [-1.55, 1.52, -3.1], fov: 54 },
    // конец проезда совпадает с началом заката, не случайно: дальше камера
    // не двигается до самого макро
    { act: 2, t: 0.336, pos: [0.75, 1.6, 2.55], look: [0.55, 1.5, -3.1], fov: 52 },
    { act: 3, t: 0.48, pos: [0.75, 1.6, 2.55], look: [0.55, 1.5, -3.1], fov: 52 },
    { act: 3, t: 0.82, pos: [0.1, 1.46, -1.55], look: [0.16, 1.46, -3.1], fov: 38 },
    { act: 3, t: 1, pos: [-1.05, 1.46, -1.55], look: [-0.98, 1.46, -3.1], fov: 38 },
  ]

  const build = (a: CamAnchor[]): CamKey[] =>
    a.map((k) => ({
      at: anchorProgress(timeline, k.act, k.t),
      pos: k.pos,
      look: k.look,
      fov: k.fov,
    }))

  const CAM: Record<FrameKind, CamKey[]> = {
    landscape: build(LANDSCAPE),
    portrait: build(PORTRAIT),
  }

  let keys = CAM[frameKind()]

  const camPos = new THREE.Vector3()
  const camLook = new THREE.Vector3()
  // Смещение камеры от покоя, -1..1 по каждой оси. Десять строк, а сцена
  // перестаёт быть картинкой и становится пространством.
  //
  // На таче источник другой: pointermove там не приходит вообще, и без
  // замены телефон получил бы намертво зафиксированную камеру. Вместо
  // мыши — автономный дрейф по времени. Гироскоп отвергнут: на iOS он
  // требует системного диалога про доступ к движению, то есть трения
  // ровно в тот момент, когда человек только открыл ссылку.
  const sway = { x: 0, y: 0, tx: 0, ty: 0 }
  const drifts = isTouch()
  // В портрете кадр тесный, и те же 16 см увода стоят дороже, чем
  // на общем плане — поэтому на таче амплитуда меньше
  const swayX = drifts ? 0.09 : 0.16
  const swayY = drifts ? 0.05 : 0.09
  let progress = 0

  if (!drifts) {
    window.addEventListener(
      'pointermove',
      (e) => {
        const vp = viewport()
        sway.tx = (e.clientX / vp.width) * 2 - 1
        sway.ty = (e.clientY / vp.height) * 2 - 1
      },
      { passive: true },
    )
  }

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
      // облёт нужен и вне сцены — иначе кадр не поставить
      sync()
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

  /**
   * Адаптивное качество: только вниз и только два шага.
   *
   * Смысл в том, что визитку могут открыть на чём угодно, а сцена — это
   * PBR-материалы, реалтайм-тени и PMREM. Замер идёт по среднему кадру
   * за две секунды непрерывного рендера: одиночные провалы (догрузка
   * текстуры, компиляция шейдера при смене коллекции) в счёт не идут,
   * иначе качество падало бы от каждой склейки.
   *
   * Порядок ступеней — от самого дешёвого на глаз к самому заметному:
   * сперва плотность пикселей, потом плотность тени.
   */
  const MIN_FPS = 42
  const SAMPLE = 120
  let lastTs = 0
  let acc = 0
  let counted = 0
  let downgrades = 0

  function watchFps(now: number) {
    const dt = now - lastTs
    lastTs = now
    // Первый кадр после запуска цикла и кадры после возврата из фона
    // всегда рваные — они не про производительность
    if (dt <= 0 || dt > 200) return

    acc += dt
    if (++counted < SAMPLE) return

    const fps = 1000 / (acc / counted)
    acc = 0
    counted = 0
    if (fps >= MIN_FPS || downgrades >= 2) return

    downgrades++
    if (downgrades === 1) {
      renderer.setPixelRatio(Math.max(0.75, renderer.getPixelRatio() * 0.75))
    } else {
      lighting.softenShadows()
    }
  }

  function frame() {
    watchFps(performance.now())

    if (freeCam) {
      controls.update()
    } else {
      if (drifts) {
        // Два синуса с несоизмеримыми периодами: рисунок движения
        // не повторяется на глаз и не читается как зацикленная анимация
        const t = performance.now() * 0.001
        sway.tx = Math.sin(t * 0.21)
        sway.ty = Math.sin(t * 0.13 + 1.7) * 0.6
      }
      sway.x += (sway.tx - sway.x) * 0.045
      sway.y += (sway.ty - sway.y) * 0.045

      const fov = sampleCam(keys, progress, camPos, camLook)
      if (Math.abs(camera.fov - fov) > 0.01) {
        camera.fov = fov
        camera.updateProjectionMatrix()
      }

      camera.position.copy(camPos)
      camera.position.x += sway.x * swayX
      camera.position.y += -sway.y * swayY
      camera.lookAt(camLook)
    }

    wall.update(performance.now() * 0.001)
    debug.setCameraReadout()
    renderer.render(scene, camera)
    if (running) requestAnimationFrame(frame)
  }

  /**
   * Цикл крутится только когда сцена в кадре.
   *
   * Раньше он заводился один раз и не останавливался никогда, а setActive
   * менял только прозрачность canvas — то есть комната со всей мебелью,
   * тенями и тонмаппингом продолжала рендериться в невидимый холст, пока
   * человек читает акт 0, коллекции и шоурум. На ноутбуке это просто
   * расточительно. На телефоне это нагрев корпуса и разряд батареи
   * на секциях, где 3D нет вообще.
   */
  let running = false
  let onStage = false
  let started = false
  let visible = !document.hidden

  function sync() {
    const want = started && visible && (onStage || freeCam)
    if (want === running) return
    running = want
    if (want) {
      // Замер начинается с чистого листа: пауза между кадрами через
      // остановленный цикл — не показатель производительности
      lastTs = performance.now()
      acc = 0
      counted = 0
      requestAnimationFrame(frame)
    }
  }

  // Потеря контекста на мобильном браузере — штатное событие: система
  // забирает GPU-память под другую вкладку или приложение. Без обработки
  // страница остаётся с намертво чёрным холстом
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault()
    // `started` гасится вместе с циклом: без этого любой следующий вызов
    // sync() (вход в сцену, возврат из фона) запустил бы рендер в мёртвый
    // контекст
    started = false
    running = false
    canvas.dataset.active = 'false'
    document.documentElement.dataset.fallback = 'true'
  })

  document.addEventListener('visibilitychange', () => {
    visible = !document.hidden
    sync()
  })

  onViewportChange((vp) => {
    camera.aspect = vp.aspect
    camera.updateProjectionMatrix()
    renderer.setSize(vp.width, vp.height)
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, maxDpr))

    // Набор кадров меняется сразу: подмена массива бесплатна, sampleCam
    // читает его каждый кадр, а перескок камеры прячется за анимацией
    // поворота экрана. Высоты актов при этом НЕ трогаются: их смена
    // требует ScrollTrigger.refresh(), а он сохраняет позицию в пикселях —
    // при новой длине сцены это уже другой прогресс, и сцена прыгнула бы
    // в другой момент драматургии. Был закат — стала раскатка.
    keys = CAM[frameKind()]
  })

  const ready = new Promise<void>((resolve) => {
    manager.onLoad = () => resolve()
  }).then(() => lighting.ready)

  ready.then(() => {
    started = true
    sync()
    // Вечернее окружение догружается уже на ходу, в начале акта 1:
    // до заката ещё сотни svh скролла, и пауза от PMREM успевает
    // отыграть там, где её никто не увидит
    lighting.loadEvening()
  })

  return {
    ready,
    setProgress(p: number) {
      progress = Math.min(1, Math.max(0, p))

      if (!debugDrivesPaste) {
        const paste = track(progress, timeline.paste.from, timeline.paste.to)
        wall.setProgress(paste)
        debug.setPasteReadout(paste)
      }

      // ── Акты 2-3: коллекции ─────────────────────────────
      // Стену клеят сразу мрамором: дорогое зритель видит в первом же
      // кадре, где что-то происходит. Потом спуск ко льну и восхождение
      // к тому же мрамору уже на закате. Порядок живёт в core/timeline.ts
      const { from, to, blend } = collectionMix(timeline.collections, progress)
      wall.setMix(from, to, blend)
      debug.setCollectionReadout(
        site.collections[from]?.name ?? '—',
        site.collections[to]?.name ?? '—',
        blend,
      )

      // Свет садится на подходе к акту 3 и садится полностью к его концу —
      // синхронно с HTML-палитрой
      if (!debugDrivesTime) {
        const t = track(progress, timeline.sunset.from, timeline.sunset.to)
        lighting.setTimeOfDay(t)
        debug.setTimeReadout(t)
      }

      // ── Акт 4: макро ────────────────────────────────────
      // Отдельный касательный луч вдоль стены: без него вечерняя комната
      // на близком плане уходила почти в чёрный. Он же ползёт вбок, и блик
      // едет по золотой прожилке
      lighting.setMacro(track(progress, timeline.macro.from, timeline.macro.to))
    },
    setActive(active: boolean) {
      canvas.dataset.active = String(active)
      onStage = active
      sync()
    },
  }
}
