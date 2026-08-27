import * as THREE from 'three'
import { RGBELoader } from 'three/examples/jsm/loaders/RGBELoader.js'
import { RectAreaLightUniformsLib } from 'three/examples/jsm/lights/RectAreaLightUniformsLib.js'
import { ROOM } from './room'
import type { Room } from './room'
import { fullAsset } from '../core/assets'

/**
 * Свет — главный риск всего проекта. Посредственно освещённая 3D-сцена
 * выглядит ДЕШЕВЛЕ хорошей фотографии, и тогда выбор three.js теряет смысл.
 *
 * Три опоры:
 *   1. HDRI как источник заполняющего света и отражений (image-based lighting)
 *   2. RectAreaLight в проёме окна — мягкий свет с площади, а не из точки
 *   3. DirectionalLight для солнца и контактных теней
 *
 * День → вечер это не смена палитры, а смена всех трёх сразу. Плюс включается
 * торшер: комната перестаёт освещаться снаружи и начинает изнутри.
 */

export interface LightParams {
  exposure: number
  envDay: number
  envEvening: number
  sunDay: number
  sunEvening: number
  windowDay: number
  windowEvening: number
  lampEvening: number
  /** Свет макро-акта: узкий тёплый луч вдоль стены */
  macro: number
  /** Сдвиг выборки тени вдоль нормали — лекарство от полос на стене */
  shadowNormalBias: number
  /** Размытие края тени */
  shadowRadius: number
  /** Яркость вида за окном днём и вечером */
  bgDay: number
  bgEvening: number
  /** Размытие вида за окном: детали пейзажа отвлекают от стены */
  bgBlur: number
  sunColorDay: string
  sunColorEvening: string
  windowColorDay: string
  windowColorEvening: string
}

export const DEFAULTS: LightParams = {
  exposure: 1.05,
  envDay: 1.0,
  envEvening: 0.14,
  sunDay: 3.1,
  sunEvening: 1.5,
  // 5.5 заливало комнату ровным светом, и пятно от окна в нём тонуло.
  // Заливка нужна мягкая, работу делает солнце
  windowDay: 3.4,
  windowEvening: 0.6,
  lampEvening: 9,
  macro: 18,
  shadowNormalBias: 0.07,
  shadowRadius: 1.6,
  // Днём окно должно быть пересвечено, как на интерьерной фотографии:
  // глаз читает пересвет как «там улица и там ярко»
  // 2.4 при размытии 0.3 давало в проёме молочное пятно вместо вида.
  // Яркость ниже, размытие почти снято: за окном становится видно, что там
  // вообще что-то есть. Дымка остаётся — резкий пейзаж перетянул бы
  // внимание со стены, ради которой всё и затевалось
  bgDay: 1.5,
  bgEvening: 0.35,
  bgBlur: 0.08,
  sunColorDay: '#fff4e2',
  sunColorEvening: '#ff9440',
  windowColorDay: '#dfe9ff',
  windowColorEvening: '#ff8c46',
}

export interface Lighting {
  setTimeOfDay(t: number): void
  /**
   * Запустить дозагрузку вечернего окружения. Вызывается сценой сразу
   * после её готовности — см. комментарий у loadEvening.
   */
  loadEvening(): void
  /**
   * Уронить теневую карту вдвое. Ступень адаптивного качества: если
   * устройство не тянет, кадры дороже плотности тени.
   * Возвращает false, когда ронять уже некуда.
   */
  softenShadows(): boolean
  /**
   * Макро-акт, 0..1. Поднимает отдельный луч вдоль стены и ведёт его вбок,
   * чтобы блик полз по золоту.
   */
  setMacro(k: number): void
  params: LightParams
  apply(): void
  ready: Promise<void>
}

export function createLighting(
  scene: THREE.Scene,
  renderer: THREE.WebGLRenderer,
  room: Room,
  manager: THREE.LoadingManager,
  /** Урезанный бюджет: мобильное железо */
  lite = false,
): Lighting {
  RectAreaLightUniformsLib.init()

  const params: LightParams = { ...DEFAULTS }
  let t = 0

  // ── Окно как площадной источник ───────────────────────
  const win = ROOM.window
  const winW = win.z1 - win.z0
  const winH = win.y1 - win.y0
  const windowLight = new THREE.RectAreaLight(0xdfe9ff, 5.5, winW, winH)
  windowLight.position.set(-ROOM.width / 2 + 0.05, (win.y0 + win.y1) / 2, (win.z0 + win.z1) / 2)
  windowLight.lookAt(4, 1.4, 0)
  scene.add(windowLight)

  // ── Свет макро-акта ───────────────────────────────────
  // К финалу комната освещена только торшером, а он далеко от главной
  // стены. На общем плане это нормально, но камера в акте 4 стоит вплотную
  // к стене — и кадр уходил почти в чёрный.
  //
  // Луч идёт вдоль стены, почти касательно: именно так виден и рельеф,
  // и разница блеска между матовым камнем и золотом. В лоб этот же свет
  // не показал бы ничего.
  const macroLight = new THREE.SpotLight(
    0xffd9a8,
    0,
    7,
    THREE.MathUtils.degToRad(42),
    0.75,
    1.1,
  )
  macroLight.position.set(2.9, 2.35, -2.55)
  macroLight.target.position.set(0.4, 1.35, -ROOM.depth / 2)
  scene.add(macroLight)
  scene.add(macroLight.target)

  let macroK = 0

  // ── Солнце и тени ─────────────────────────────────────
  const sun = new THREE.DirectionalLight(0xfff4e2, 2.6)
  sun.castShadow = true
  // 4096 вместо 2048: показ идёт с ноутбука, а плотность текселей теневой
  // карты — половина лечения полос на близком плане. Второй половиной
  // работает normalBias ниже.
  //
  // На телефоне 1024: карта 4096² — это 64 МБ видеопамяти, а на экране
  // 390 px тень от окна всё равно размазана радиусом 1.6, и разницы
  // в плотности не видно нигде
  const shadowMap = lite ? 1024 : 4096
  sun.shadow.mapSize.set(shadowMap, shadowMap)
  sun.shadow.camera.near = 1
  sun.shadow.camera.far = 24
  // Рамка теней накрывает комнату с запасом: обрезанная тень выглядит
  // как оборванный край пятна на полу
  sun.shadow.camera.left = -7.5
  sun.shadow.camera.right = 7.5
  sun.shadow.camera.top = 6
  sun.shadow.camera.bottom = -3
  // ПОЛОСЫ НА СТЕНЕ. К вечеру солнце идёт почти вдоль главной стены, а сама
  // она целиком лежит в тени от стены с окном. При таком скользящем угле
  // сравнение глубины ошибается полосами — это акне теневой карты, и на
  // макро-плане оно занимало весь кадр.
  //
  // Лечится сдвигом точки выборки вдоль НОРМАЛИ (normalBias), а не общим
  // смещением глубины: bias двигает всю тень и отрывает её от предметов,
  // normalBias действует только там, где поверхность стоит к свету ребром.
  sun.shadow.bias = -0.0002
  sun.shadow.normalBias = 0.07
  sun.shadow.radius = 1.6
  sun.target.position.set(0.8, 0.9, -1.2)
  scene.add(sun, sun.target)

  // Слабая подсветка снизу: имитирует отражение от пола,
  // без неё низ стены проваливается в грязь
  const bounce = new THREE.HemisphereLight(0xfff2e0, 0x6b5a48, 0.25)
  scene.add(bounce)

  // ── HDRI ──────────────────────────────────────────────
  const pmrem = new THREE.PMREMGenerator(renderer)
  pmrem.compileEquirectangularShader()

  let dayEnv: THREE.Texture | null = null
  let eveningEnv: THREE.Texture | null = null
  let currentEnv: 'day' | 'evening' = 'day'

  // Дневное окружение — часть первого кадра, оно идёт через общий менеджер
  // и попадает в шкалу прелоадера
  const rgbe = new RGBELoader(manager)
  const ready = new Promise<void>((res) =>
    rgbe.load(fullAsset('hdri/day.hdr'), (tx) => {
      dayEnv = pmrem.fromEquirectangular(tx).texture
      tx.dispose()
      scene.environment = dayEnv
      // Тот же HDRI идёт фоном. Без фона в оконном проёме видна пустота
      // рендерера, и окно читается чёрной дырой в стене.
      // Размытие обязательно: узнаваемый пейзаж за окном перетягивает
      // на себя внимание, а сцена здесь про стену
      scene.background = dayEnv
      res()
    }),
  )

  /**
   * Вечернее окружение грузится ЛЕНИВО, отдельным загрузчиком мимо
   * менеджера — 1.4 МБ уходят из первого ожидания.
   *
   * Момент выбран не «когда понадобится». Понадобится оно на прогрессе
   * 0.68, но `PMREMGenerator` на мобильном GPU — это заметная пауза,
   * и поставить её на начало заката значило бы уронить кадры ровно там,
   * где человек смотрит, как садится солнце. Поэтому загрузка стартует
   * сразу за готовностью сцены, то есть в самом начале акта 1: до заката
   * ещё сотни svh скролла.
   *
   * Если вечернее окружение не успело или не пришло вовсе, подмена
   * в setTimeOfDay просто не случится и сцена доиграет на дневном —
   * свет и палитра всё равно сядут, они на отдельных источниках.
   */
  let eveningStarted = false
  function loadEvening() {
    if (eveningStarted) return
    eveningStarted = true
    new RGBELoader().load(
      fullAsset('hdri/evening.hdr'),
      (tx) => {
        eveningEnv = pmrem.fromEquirectangular(tx).texture
        tx.dispose()
      },
    )
  }

  // Дневной вид идёт как есть, вечерний уходит в холодный сумрак
  const vistaDay = new THREE.Color(0xffffff)
  const vistaEvening = new THREE.Color(0x2a3450)

  const cDaySun = new THREE.Color()
  const cEveSun = new THREE.Color()
  const cDayWin = new THREE.Color()
  const cEveWin = new THREE.Color()

  const lerp = (a: number, b: number, k: number) => a + (b - a) * k

  function apply() {
    cDaySun.set(params.sunColorDay)
    cEveSun.set(params.sunColorEvening)
    cDayWin.set(params.windowColorDay)
    cEveWin.set(params.windowColorEvening)

    // Окно
    windowLight.intensity = lerp(params.windowDay, params.windowEvening, t)
    windowLight.color.copy(cDayWin).lerp(cEveWin, t)

    // Солнце: к вечеру садится ниже и уходит в тепло
    sun.intensity = lerp(params.sunDay, params.sunEvening, t)
    sun.color.copy(cDaySun).lerp(cEveSun, t)
    sun.position.set(
      lerp(-9, -11, t),
      lerp(5.2, 1.15, t), // вот здесь и происходит закат
      lerp(-0.4, 2.4, t),
    )

    // Окружение
    const envI = lerp(params.envDay, params.envEvening, t)
    scene.environmentIntensity = envI

    // Подмена HDRI в момент, когда окружение почти погашено —
    // иначе переход виден скачком в отражениях
    const wantEvening = t > 0.55
    if (wantEvening && currentEnv === 'day' && eveningEnv) {
      scene.environment = eveningEnv
      scene.background = eveningEnv
      currentEnv = 'evening'
    } else if (!wantEvening && currentEnv === 'evening' && dayEnv) {
      scene.environment = dayEnv
      scene.background = dayEnv
      currentEnv = 'day'
    }

    // Вид за окном: днём пересвечен, к вечеру гаснет вместе с улицей
    scene.backgroundIntensity = lerp(params.bgDay, params.bgEvening, t)
    scene.backgroundBlurriness = params.bgBlur

    // Парк за окном садится в сумерки вместе с комнатой. Он не освещается
    // сценой (материал без света), поэтому темнеет умножением цвета
    const vistaMat = room.vista.material as THREE.MeshBasicMaterial
    vistaMat.color.copy(vistaDay).lerp(vistaEvening, t)

    bounce.intensity = lerp(0.25, 0.06, t)

    // Торшер включается во второй половине перехода
    const lampT = Math.max(0, (t - 0.5) / 0.5)
    room.lampLight.intensity = lampT * params.lampEvening
    const shade = room.lampShade.material as THREE.MeshStandardMaterial
    shade.emissiveIntensity = lampT * 1.8

    // Тени: числа доводятся по картинке, поэтому живут в параметрах
    sun.shadow.normalBias = params.shadowNormalBias
    sun.shadow.radius = params.shadowRadius

    applyMacro()

    renderer.toneMappingExposure = params.exposure
  }

  /**
   * Луч макро-акта. Гаснет вне акта полностью — в общих планах он
   * выдал бы себя пятном на стене, которому неоткуда взяться.
   */
  function applyMacro() {
    macroLight.intensity = macroK * params.macro
    // Пятно света идёт за камерой: та едет справа налево, и точка,
    // на которую нацелен луч, повторяет её путь. Иначе камера уезжает
    // из освещённого куска стены в темноту.
    //
    // Источник смещается МЕНЬШЕ, чем цель, и это делает две вещи сразу:
    // угол падения по ходу меняется, поэтому блик ползёт по прожилке,
    // а не едет вместе с кадром; и расстояние до пятна растёт, поэтому
    // кадр к концу акта сам собой садится в полумрак
    macroLight.position.x = 2.5 - macroK * 1.1
    macroLight.target.position.x = 0.25 - macroK * 1.1
    macroLight.target.updateMatrixWorld()
  }

  apply()

  return {
    params,
    apply,
    ready,
    loadEvening,
    softenShadows() {
      const next = Math.max(512, sun.shadow.mapSize.x / 2)
      if (next === sun.shadow.mapSize.x) return false
      sun.shadow.mapSize.set(next, next)
      // Карту нужно выбросить руками: three пересоздаст её под новый
      // размер только если старой нет
      sun.shadow.map?.dispose()
      sun.shadow.map = null
      return true
    },
    setMacro(k: number) {
      macroK = Math.min(1, Math.max(0, k))
      // Тени: числа доводятся по картинке, поэтому живут в параметрах
    sun.shadow.normalBias = params.shadowNormalBias
    sun.shadow.radius = params.shadowRadius

    applyMacro()
    },
    setTimeOfDay(next: number) {
      t = Math.min(1, Math.max(0, next))
      apply()
    },
  }
}
