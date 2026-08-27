import * as THREE from 'three'
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { loadFloorMaterial, loadPlasterMaps, tileUv } from './materials'
import { patchAO, configureRoomAO } from './ao'

/**
 * Геометрия комнаты.
 *
 * Держится намеренно простой: весь бюджет качества уходит в свет и материал,
 * а не в полигоны. Посредственно освещённая сложная комната выглядит хуже
 * простой, но хорошо освещённой.
 *
 * Кресло и торшер стоят здесь не для красоты, а для МАСШТАБА: без предмета
 * известного размера мозг не верит, что перед ним настоящее пространство.
 * Это главная причина, по которой пустые 3D-комнаты выглядят фальшиво.
 */

export const ROOM = {
  width: 6.4,
  // Глубина увеличена ради камеры: чем дальше можно отойти от главной
  // стены, тем спокойнее общий план. Ширина зажата тригонометрией —
  // при 16:9 стена 6.4 м требует кадра высотой 3.6 м, а комната 3.3.
  depth: 6.2,
  height: 3.3,
  /** Окно в левой стене */
  window: { x: -3.2, y0: 0.6, y1: 2.8, z0: -1.5, z1: 0.7 },
  plinth: 0.12,
  cornice: 0.16,
} as const

export interface Room {
  group: THREE.Group
  /** Вид за окном — отдельная плоскость, гаснет к вечеру */
  vista: THREE.Mesh
  /** Главная стена — та, что одевается обоями */
  heroWall: THREE.Mesh
  /** Правая стена, одевается вторым каскадом */
  sideWall: THREE.Mesh
  floor: THREE.Mesh
  lampLight: THREE.PointLight
  lampShade: THREE.Mesh
}

const W = ROOM.width
const D = ROOM.depth
const H = ROOM.height

/**
 * Штукатурка. Гладкий цвет без карт выглядит картоном: свет ложится на него
 * идеально ровно, чего в жизни не бывает. Зерно нормали и разброс
 * шероховатости стоят двух текстур, а дают комнате поверхность.
 */
function plasterMaterial(
  color: number,
  maps?: { normalMap: THREE.Texture; roughnessMap: THREE.Texture },
): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color,
    roughness: 0.94,
    metalness: 0,
    ...(maps ?? {}),
  })
  if (maps) m.normalScale.set(0.5, 0.5)
  patchAO(m)
  return m
}

function box(
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
  m.position.set(x, y, z)
  m.castShadow = true
  m.receiveShadow = true
  return m
}

export function buildRoom(manager: THREE.LoadingManager): Room {
  const group = new THREE.Group()

  // Размеры коробки нужны затенению стыков — оно считается аналитически
  configureRoomAO(W, H, D)

  // Тон разведён по трём поверхностям. Раньше стены, потолок и наличники
  // были почти одного белого, и в кадре сливались в одно пятно
  const plasterMaps = loadPlasterMaps(manager)
  const plaster = plasterMaterial(0xdcd6ca, plasterMaps) // стены — теплее и глубже
  const ceilingMat = plasterMaterial(0xeae7e2, plasterMaps) // потолок светлее
  const trim = plasterMaterial(0xf6f3ee) // наличники и профили — самое светлое

  // Стена с окном — САМАЯ ТЁМНАЯ в комнате. Так в жизни: она подсвечена
  // сзади, свет уходит от неё внутрь комнаты. У нас она наоборот оказалась
  // светлее главной, из-за чего выглядела плоской белой плитой — фактура
  // в пересвете не читается ни при какой текстуре
  const windowWallMat = plasterMaterial(0xc4bdb0, plasterMaps)
  windowWallMat.normalScale.set(0.8, 0.8)

  // ── Пол ───────────────────────────────────────────────
  const floorMat = loadFloorMaterial(manager)
  patchAO(floorMat)
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat)
  floor.rotation.x = -Math.PI / 2
  floor.receiveShadow = true
  group.add(floor)

  // ── Потолок ───────────────────────────────────────────
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilingMat)
  tileUv(ceiling.geometry, W, D)
  ceiling.rotation.x = Math.PI / 2
  ceiling.position.y = H
  ceiling.receiveShadow = true
  group.add(ceiling)

  // ── Главная стена (дальняя) ───────────────────────────
  const heroWall = new THREE.Mesh(new THREE.PlaneGeometry(W, H), plaster)
  tileUv(heroWall.geometry, W, H)
  heroWall.position.set(0, H / 2, -D / 2)
  heroWall.receiveShadow = true
  group.add(heroWall)

  // ── Правая стена ──────────────────────────────────────
  const sideWall = new THREE.Mesh(new THREE.PlaneGeometry(D, H), plaster)
  tileUv(sideWall.geometry, D, H)
  sideWall.rotation.y = -Math.PI / 2
  sideWall.position.set(W / 2, H / 2, 0)
  sideWall.receiveShadow = true
  group.add(sideWall)

  // ── Левая стена с окном ───────────────────────────────
  // Собрана из четырёх кусков вокруг проёма — так обходимся без
  // булевых операций, которые в вебе дороги и ломают UV.
  const win = ROOM.window
  const leftMat = windowWallMat
  const pieces: [number, number, number, number][] = [
    // [центр z, центр y, размер z, размер y]
    [(-D / 2 + win.z0) / 2, H / 2, win.z0 + D / 2, H], // ближе к дальней стене
    [(win.z1 + D / 2) / 2, H / 2, D / 2 - win.z1, H], // ближе к зрителю
    [(win.z0 + win.z1) / 2, win.y0 / 2, win.z1 - win.z0, win.y0], // под окном
    [
      (win.z0 + win.z1) / 2,
      (win.y1 + H) / 2,
      win.z1 - win.z0,
      H - win.y1,
    ], // над окном
  ]
  for (const [cz, cy, sz, sy] of pieces) {
    if (sz <= 0 || sy <= 0) continue
    const p = new THREE.Mesh(new THREE.PlaneGeometry(sz, sy), leftMat)
    tileUv(p.geometry, sz, sy)
    p.rotation.y = Math.PI / 2
    p.position.set(-W / 2, cy, cz)
    p.receiveShadow = true
    // Куски стены ОБЯЗАНЫ отбрасывать тень. Без этого солнце светит сквозь
    // стену, комната освещается ровно и мертво, а главное — не возникает
    // пятна от окна. Именно оно в интерьерном кадре делает почти всю работу
    p.castShadow = true
    group.add(p)
  }

  // ── Оконная рама с переплётом ─────────────────────────
  const frameMat = plasterMaterial(0xfaf8f4)
  const fx = -W / 2 + 0.06
  const wz = (win.z0 + win.z1) / 2
  const wh = win.y1 - win.y0
  const ww = win.z1 - win.z0
  const wy = (win.y0 + win.y1) / 2
  const t = 0.07
  group.add(box(0.1, t, ww + t * 2, frameMat, fx, win.y0, wz)) // низ
  group.add(box(0.1, t, ww + t * 2, frameMat, fx, win.y1, wz)) // верх
  group.add(box(0.1, wh, t, frameMat, fx, wy, win.z0)) // левый
  group.add(box(0.1, wh, t, frameMat, fx, wy, win.z1)) // правый
  group.add(box(0.08, 0.05, ww, frameMat, fx, wy + 0.25, wz)) // горизонталь
  group.add(box(0.08, wh, 0.05, frameMat, fx, wy, wz)) // вертикаль

  // Откосы — дают глубину проёма, без них окно выглядит наклейкой.
  // Раньше был только нижний; боковые и верхний добавлены потом: именно
  // они показывают ТОЛЩИНУ стены, а с ней окно перестаёт быть дыркой
  // Подоконник глубокий, боковые и верхний откосы сидят ГЛУБЖЕ рамы,
  // иначе они читаются вторым слоем наличника, а не толщиной стены
  group.add(box(0.24, 0.06, ww, trim, -W / 2 + 0.12, win.y0, wz)) // подоконник
  const rd = 0.14
  const rx = -W / 2 + 0.17
  group.add(box(rd, 0.04, ww, trim, rx, win.y1, wz)) // верхний
  group.add(box(rd, wh, 0.04, trim, rx, wy, win.z0)) // левый
  group.add(box(rd, wh, 0.04, trim, rx, wy, win.z1)) // правый

  // ── Плинтус и карниз ──────────────────────────────────
  const p = ROOM.plinth
  const c = ROOM.cornice
  group.add(box(W, p, 0.04, trim, 0, p / 2, -D / 2 + 0.02))
  group.add(box(0.04, p, D, trim, W / 2 - 0.02, p / 2, 0))
  group.add(box(W, c, 0.07, trim, 0, H - c / 2, -D / 2 + 0.035))
  group.add(box(0.07, c, D, trim, W / 2 - 0.035, H - c / 2, 0))

  // ── Вид за окном ──────────────────────────────────────
  // Фотография парка на собственной геометрии, а не только HDRI фоном.
  // Причина — ПАРАЛЛАКС: у задника есть положение в пространстве, и при
  // движении камеры вид смещается относительно проёма. Фон так не умеет,
  // он приклеен к бесконечности, и окно с ним читается наклейкой.
  //
  // Задник ЦИЛИНДРИЧЕСКИЙ, и это не украшательство. Плоский не работал:
  // подойдя к окну вплотную, зритель видит через проём угол шире, чем
  // ширина плоскости, и по краям проступал фон. Цилиндр, поставленный
  // вокруг окна, закрывает сектор целиком с любой точки комнаты.
  //
  // Размеры не произвольные. Вырез снят под 120° по горизонтали и 61°
  // по вертикали; на радиусе 14 м это дуга и высота 14.95 м (R × угол
  // в радианах). Такая посадка сохраняет угловой масштаб оригинала —
  // дома не игрушечные и не великанские.
  const VISTA_R = 14
  const VISTA_H = 14.95
  const vistaTex = loadTex(manager, `${import.meta.env.BASE_URL}assets/vista/view.webp`, true)
  // Изнутри дуги развёртка идёт справа налево — разворачиваем по U,
  // иначе парк оказывается зеркальным
  vistaTex.repeat.x = -1
  vistaTex.offset.x = 1

  const vistaMat = new THREE.MeshBasicMaterial({
    map: vistaTex,
    // Фотография уже тонмапнута. Второй проход ACES сожрал бы ей контраст
    toneMapped: false,
    side: THREE.BackSide,
  })
  const vista = new THREE.Mesh(
    new THREE.CylinderGeometry(
      VISTA_R,
      VISTA_R,
      VISTA_H,
      96,
      1,
      true,
      // Дуга 120°, развёрнутая серединой на -X, то есть наружу от окна.
      // Этого хватает: из любой точки съёмочного маршрута камера видит
      // через проём сектор не шире ±50°
      -Math.PI * (5 / 6),
      (Math.PI * 2) / 3,
    ),
    vistaMat,
  )
  // Ось цилиндра проходит через окно, а не через центр комнаты: сектор
  // должен смотреть именно в проём.
  // Горизонт в вырезе идёт на 65% высоты — отсюда посадка по Y:
  // он обязан оказаться на уровне глаз, а не под потолком
  vista.position.set(-W / 2, 3.8, (win.z0 + win.z1) / 2)
  group.add(vista)

  // ── Шторы ─────────────────────────────────────────────
  // Две панели по краям проёма вместо одной поперёк окна: так они
  // обрамляют свет, а не гасят его. И это единственное тёплое пятно
  // в комнате до оклейки — белая штора на белой стене не читалась вовсе
  const rodY = win.y1 + 0.28
  // Штора висит ПЕРЕД откосами. Раньше стояла на 0.2 от стены, ровно
  // на глубине бокового откоса, и рама протыкала ткань насквозь
  const curtainX = -W / 2 + 0.32
  const curtainMat = makeCurtainMaterial(manager)
  for (const cz of [win.z0 - 0.34, win.z1 + 0.34]) {
    const panel = makeCurtain(0.9, rodY - 0.06, curtainMat)
    panel.position.set(curtainX, rodY - 0.04, cz)
    panel.rotation.y = Math.PI / 2
    group.add(panel)
  }

  // Карниз: без него панели висят в воздухе
  const rodMat = new THREE.MeshStandardMaterial({
    color: 0x3a342e,
    roughness: 0.45,
    metalness: 0.65,
  })
  const rod = new THREE.Mesh(
    new THREE.CylinderGeometry(0.018, 0.018, win.z1 - win.z0 + 1.5, 12),
    rodMat,
  )
  rod.rotation.x = Math.PI / 2
  rod.position.set(curtainX, rodY, (win.z0 + win.z1) / 2)
  rod.castShadow = true
  group.add(rod)

  // ── Торшер ────────────────────────────────────────────
  const lampMat = new THREE.MeshStandardMaterial({
    color: 0x2e2a26,
    roughness: 0.4,
    metalness: 0.7,
  })
  const lamp = new THREE.Group()
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 1.5, 12), lampMat)
  pole.position.y = 0.75
  pole.castShadow = true
  const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.18, 0.03, 20), lampMat)
  foot.position.y = 0.015
  const lampShade = new THREE.Mesh(
    new THREE.CylinderGeometry(0.19, 0.24, 0.26, 24, 1, true),
    new THREE.MeshStandardMaterial({
      color: 0xf3e7d2,
      roughness: 0.85,
      side: THREE.DoubleSide,
      emissive: 0xffd9a0,
      emissiveIntensity: 0,
    }),
  )
  lampShade.position.y = 1.55
  const lampLight = new THREE.PointLight(0xffc98a, 0, 6, 2)
  lampLight.position.y = 1.5
  lamp.add(pole, foot, lampShade, lampLight)
  lamp.position.set(2.05, 0, -1.55)
  group.add(lamp)

  // ── Ковёр ─────────────────────────────────────────────
  // Кладётся под кресло: разбивает большое пятно паркета и связывает
  // мебель в группу. Без него кресло с торшером стоят по пустому полу
  const rugMat = new THREE.MeshStandardMaterial({
    map: loadTex(manager, `${import.meta.env.BASE_URL}assets/carpet/albedo.webp`, true),
    normalMap: loadTex(manager, `${import.meta.env.BASE_URL}assets/carpet/normal.webp`),
    roughnessMap: loadTex(manager, `${import.meta.env.BASE_URL}assets/carpet/roughness.webp`),
    roughness: 1,
    metalness: 0,
  })
  rugMat.normalScale.set(0.7, 0.7)
  const RUG = { w: 3.0, d: 2.2 }
  const rug = new THREE.Mesh(new THREE.PlaneGeometry(RUG.w, RUG.d), rugMat)
  tileUv(rug.geometry, RUG.w, RUG.d, 1.0)
  rug.rotation.x = -Math.PI / 2
  // На волос над полом: вровень получаем мерцание z-fighting
  rug.position.set(-0.75, 0.004, -0.5)
  rug.receiveShadow = true
  group.add(rug)

  // ── Предметы ──────────────────────────────────────────
  // Кресло — единственный предмет с известным размером в кадре. Без него
  // мозг не считывает масштаб, и комната читается как макет, а не как жильё.
  // Столик и растение добавлены потом: одно кресло на сорок метров
  // выглядело складом, а не гостиной.
  //
  // Кресло сменено с резного ArmChair_01: викторианская резьба спорила
  // с остальной комнатой (гладкая штукатурка, мраморный столик, простой
  // торшер) и тянула кадр в антикварную лавку. Здесь сцена про стену,
  // и мебель обязана быть фоном, а не предметом разглядывания.
  const gltf = new GLTFLoader(manager)

  loadProp(gltf, group, `${import.meta.env.BASE_URL}assets/models/modern_arm_chair_01/modern_arm_chair_01_1k.gltf`, {
    x: -1.35,
    z: -0.55,
    rotY: Math.PI * 0.72,
  })

  loadProp(
    gltf,
    group,
    `${import.meta.env.BASE_URL}assets/models/coffee_table_round_01/coffee_table_round_01_1k.gltf`,
    { x: 0.15, z: -0.15, rotY: 0.4, height: 0.45 },
  )

  loadProp(
    gltf,
    group,
    `${import.meta.env.BASE_URL}assets/models/potted_plant_04/potted_plant_04_1k.gltf`,
    { x: 2.45, z: -2.45, rotY: -0.6, height: 1.05 },
  )

  return { group, vista, heroWall, sideWall, floor, lampLight, lampShade }
}

function loadTex(
  manager: THREE.LoadingManager,
  url: string,
  srgb = false,
): THREE.Texture {
  const t = new THREE.TextureLoader(manager).load(url)
  t.wrapS = t.wrapT = THREE.RepeatWrapping
  t.anisotropy = 16
  if (srgb) t.colorSpace = THREE.SRGBColorSpace
  return t
}

interface PropPlacement {
  x: number
  z: number
  rotY?: number
  /** Целевая высота в метрах. Задана — модель масштабируется под неё */
  height?: number
}

/**
 * Постановка модели на пол.
 *
 * Высота задаётся в метрах, а не масштабом: рендер я не вижу, и подбирать
 * коэффициент вслепую — это переписка на десять итераций. Модель меряется
 * по своей габаритной коробке и сама садится на пол.
 */
function loadProp(
  loader: GLTFLoader,
  parent: THREE.Group,
  url: string,
  p: PropPlacement,
): void {
  loader.load(url, (gltf) => {
    const obj = gltf.scene
    obj.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) {
        o.castShadow = true
        o.receiveShadow = true
      }
    })

    const box = new THREE.Box3().setFromObject(obj)
    const size = box.getSize(new THREE.Vector3())
    if (p.height && size.y > 0.001) {
      const k = p.height / size.y
      obj.scale.setScalar(k)
      box.setFromObject(obj)
    }
    // Ставим низом на пол: у моделей начало координат бывает где угодно
    obj.position.set(p.x, -box.min.y, p.z)
    obj.rotation.y = p.rotY ?? 0
    parent.add(obj)
  })
}

/**
 * Ткань шторы: плетение из CC0-фактуры, цвет — множителем.
 *
 * Плоский цвет без карт сливался со стеной: у ткани и штукатурки
 * получалась одна и та же поверхность, отличавшаяся только оттенком.
 * Отличать материалы должна ФАКТУРА, а не тон.
 */
function makeCurtainMaterial(
  manager: THREE.LoadingManager,
): THREE.MeshStandardMaterial {
  const tex = (name: string, srgb = false) => {
    const t = loadTex(manager, `${import.meta.env.BASE_URL}assets/fabric/${name}.webp`, srgb)
    t.repeat.set(2, 6)
    return t
  }
  const m = new THREE.MeshStandardMaterial({
    // Глубокий тёплый греж вместо кремового: светлая ткань у светлого окна
    // всегда уходит в пересвет и пропадает
    color: 0xa88b62,
    map: tex('albedo', true),
    normalMap: tex('normal'),
    roughnessMap: tex('roughness'),
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  })
  m.normalScale.set(0.8, 0.8)
  return m
}

/** Штора: плоскость с синусоидальной складкой по вершинам. */
function makeCurtain(
  width: number,
  height: number,
  mat: THREE.MeshStandardMaterial,
): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height, 40, 2)
  const pos = geo.attributes.position!
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    // складка глубже внизу — ткань висит свободнее
    const slack = 0.5 + (0.5 - y / height) * 0.5
    pos.setZ(i, Math.sin((x / width) * Math.PI * 5) * 0.075 * slack)
  }
  geo.computeVertexNormals()

  const m = new THREE.Mesh(geo, mat)
  m.geometry.translate(0, -height / 2, 0)
  m.castShadow = true
  m.receiveShadow = true
  return m
}
