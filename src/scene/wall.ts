import * as THREE from 'three'
import { site } from '../site.config'
import { ROOM } from './room'
import type { WallpaperMaterial } from './materials'
import { injectAO } from './ao'

/**
 * Оклейка стены.
 *
 * Обои клеят полосами, встык, слева направо, каждую сверху вниз. Заказчик
 * занимается этим каждый день, и сплошное полотно он подсознательно считает
 * работой человека со стороны.
 *
 * Реализация: НЕ отдельные меши на каждую полосу, а одна плоскость, где
 * полосы вычисляются в шейдере из UV. Причины:
 *   1. рисунок физически непрерывен → раппорт на стыках сходится сам
 *   2. один материал → смена коллекции не вызывает шесть перекомпиляций
 *   3. один вызов отрисовки вместо шести
 *
 * Рулон — отдельный меш: у цилиндра своя развёртка, и шейдер полос его бы
 * разрезал.
 *
 * Порядок строго последовательный: рулон один, он не может раскатывать две
 * полосы одновременно.
 *
 * ВСЕ полосы идут одинаково: рулон выходит сверху и опускается вниз.
 * Обратного хода нет. Отменённый вариант — рулон физически переезжал от низа
 * доклеенной полосы к верху следующей: на экране это читалось как один рулон,
 * бегающий по всей стене снизу вверх, то есть как баг, а не как работа.
 * Доклеенный рулон уходит под пол, новый спускается из-за потолка.
 */

/** Доля слота полосы, отданная выходу нового рулона (остальное — раскатка). */
const CARRY = 0.13

/**
 * Бумага доходит до плинтуса раньше, чем рулон заканчивает ход: последние
 * 12% хода полосу уже отрезали, и рулон просто уносят вниз.
 */
const PAPER_SPAN = 0.88

/** Радиус рулона: полный и к концу полосы. */
const R0 = 0.075
const R1 = 0.028

/**
 * Оклеиваемое поле стены: от верха плинтуса до низа карниза.
 * Обои не заводят ни на плинтус, ни на карниз — их клеят между ними,
 * и полотно во всю высоту стены сразу выдаёт, что комнату рисовали,
 * а не оклеивали.
 */
const PAPER_TOP = ROOM.height - ROOM.cornice
const PAPER_BOTTOM = ROOM.plinth

export const PAPER = {
  top: PAPER_TOP,
  bottom: PAPER_BOTTOM,
  height: PAPER_TOP - PAPER_BOTTOM,
} as const

const easeInOut = (t: number) => (t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2)

/**
 * Настройки поверхности обоев. Вынесены в ручки, потому что довожу их
 * не я: рендер вижу только пользователь, он крутит ползунки и присылает
 * числа.
 */
export interface PaperParams {
  /** Сила рельефа: 1 — как в карте, меньше — спокойнее */
  normalScale: number
  /** Нижний порог шероховатости: во что упирается блеск */
  roughFloor: number
  /** Сглаживание блеска: гасит рябь металлика на близком плане */
  specAA: number
}

export const PAPER_DEFAULTS: PaperParams = {
  normalScale: 1,
  roughFloor: 0.2,
  specAA: 1.2,
}

export interface Wall {
  group: THREE.Group
  /** 0 — голая стена, 1 — оклеена целиком */
  setProgress(w: number): void
  /** Мгновенная смена коллекции — для отладки и стартового состояния */
  setCollection(index: number): void
  /**
   * Что на стене: коллекция снизу, коллекция сверху и доля, на которую
   * верхняя проступила. Смена идёт растворением — полотно не переклеивают
   * заново, его примеряют. Направление любое: сразу после оклейки стена
   * спускается со мрамора обратно ко льну.
   */
  setMix(from: number, to: number, blend: number): void
  /** Рельеф, порог шероховатости и сглаживание блеска */
  setPaper(p: PaperParams): void
  update(time: number): void
}

export function createWall(papers: WallpaperMaterial[]): Wall {
  const group = new THREE.Group()

  const W = ROOM.width
  // Метровые обои: 1.06 м — реальный стандарт, и он же даёт вдвое меньше
  // стыков, чем полуметровые. 6.4 / 1.06 = 6.04 → шесть полос.
  const strips = Math.max(1, Math.round(W / site.product.rollWidthM))
  // Ширина полосы берётся от стены, а не из конфига: остаток от деления
  // иначе вылез бы щелью с краю
  const stripW = W / strips

  // ── Полотно ───────────────────────────────────────────
  // Объекты юниформов создаются ОДИН раз и передаются в шейдер по ссылке.
  // Смена коллекции вызывает перекомпиляцию, и если создавать их внутри
  // onBeforeCompile, прогресс оклейки обнулится прямо посреди сцены.
  const uniforms = {
    uProgress: { value: 0 },
    uTime: { value: 0 },
    uStrips: { value: strips },
    uCarry: { value: CARRY },
    uSpan: { value: PAPER_SPAN },
    uRoughFloor: { value: PAPER_DEFAULTS.roughFloor },
    uSpecAA: { value: PAPER_DEFAULTS.specAA },
  }

  // Материал полотна СВОЙ, а не взятый из коллекции. Это не педантизм:
  // смена коллекции копирует карты в материал стены, и если бы им был
  // papers[0].material, лён затирался бы мрамором в момент первого же
  // перехода — и обратно уже не возвращался. Стена показывала бы мрамор
  // там, где по сценарию лён.
  const material = new THREE.MeshStandardMaterial({
    roughness: 1,
    metalness: 0,
    envMapIntensity: 1,
  })
  copyMaps(material, papers[0]!.material)
  patchStripShader(material, uniforms)

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(W, PAPER.height), material)
  // На волос перед штукатуркой: иначе z-fighting выдаст себя мерцанием.
  // По высоте полотно сидит ровно между плинтусом и карнизом — они стоят
  // ближе к зрителю и закрывают кромки бумаги собой, как в жизни.
  mesh.position.set(0, (PAPER_TOP + PAPER_BOTTOM) / 2, -ROOM.depth / 2 + 0.004)
  mesh.receiveShadow = true
  mesh.castShadow = false
  group.add(mesh)

  // ── Слой примерки ─────────────────────────────────────
  // Смена коллекции — растворение, а не подмена: зритель должен увидеть
  // ПЕРЕХОД, иначе это читается как склейка видео. Отдельный меш поверх
  // основного, с прозрачностью по прогрессу.
  const fadeMat = new THREE.MeshStandardMaterial({
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: 0,
    // Слои совпадают по глубине — писать в буфер второму незачем
    depthWrite: false,
  })
  // Карты примерочного слоя проставлены сразу, хотя он и невидим: без них
  // шейдер собрался бы без сэмплеров и перекомпилировался посреди сцены,
  // ровно в кадре первого перехода — то есть подвисанием на самом видном месте
  copyMaps(fadeMat, papers[0]!.material)
  patchStripShader(fadeMat, uniforms)

  const fadeMesh = new THREE.Mesh(mesh.geometry, fadeMat)
  fadeMesh.position.copy(mesh.position)
  fadeMesh.position.z += 0.002
  fadeMesh.receiveShadow = true
  fadeMesh.visible = false
  group.add(fadeMesh)

  // ── Рулон ─────────────────────────────────────────────
  // Радиус убывает по мере разматывания. Физически за одну полосу рулон
  // почти не худеет — 10 метров бумаги толщиной 0.2 мм дают ничтожную
  // разницу. Поэтому убывание сознательно преувеличено: глаз ждёт именно
  // его, и без этого рулон читается как труба, а не как рулон.
  const rollMat = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0 })
  copyMaps(rollMat, papers[0]!.material)

  // Ось цилиндра — Y. Группа кладёт его набок (ось вдоль стены), а сам меш
  // крутится вокруг собственной Y. Смешивать оба поворота в одном Эйлере
  // нельзя: порядок осей начнёт вносить паразитный крен.
  const roll = new THREE.Group()
  roll.rotation.z = Math.PI / 2
  roll.visible = false

  const rollMesh = new THREE.Mesh(
    new THREE.CylinderGeometry(1, 1, stripW * 0.98, 28, 1),
    rollMat,
  )
  rollMesh.castShadow = true
  roll.add(rollMesh)
  group.add(roll)

  /**
   * Угол поворота за одну полностью размотанную полосу.
   * dθ = dy / R(r), R убывает линейно → интеграл даёт логарифм.
   * Считаем честно, иначе рулон «проскальзывает» по бумаге.
   */
  const SPIN_PER_STRIP = (PAPER.height / (R1 - R0)) * Math.log(R1 / R0)

  /** Центр полосы по X. */
  const stripX = (i: number) => -W / 2 + stripW * (i + 0.5)

  let progress = 0
  // Обе ссылки соответствуют картам, которыми материалы уже заряжены выше
  let current = 0
  let fading = 0

  function layout() {
    uniforms.uProgress.value = progress

    if (progress <= 0 || progress >= 1) {
      roll.visible = false
      return
    }

    // Слоты полос идут строго по очереди: рулон один
    const raw = progress * strips
    const si = Math.min(strips - 1, Math.floor(raw))
    const local = raw - si

    roll.visible = true

    const x = stripX(si)
    let cy: number // центр рулона по вертикали
    let radius: number
    let spin: number

    // Рулон висит чуть ниже кромки: бумага сходит с его верха и уходит
    // вверх по стене
    const centerAt = (edge: number, r: number) => edge - r * 0.6

    if (local < CARRY) {
      // Выход рулона. Он спускается к началу своей полосы из-за потолка,
      // где его не видно, и делает это на месте — никаких перемещений
      // вдоль стены и тем более снизу вверх.
      const t = easeInOut(local / CARRY)
      radius = R0
      const from = ROOM.height + 0.7
      cy = from + (centerAt(PAPER_TOP, R0) - from) * t
      spin = si * SPIN_PER_STRIP
    } else {
      // Раскатка: рулон идёт сверху вниз и худеет
      const r = (local - CARRY) / (1 - CARRY)
      radius = R0 + (R1 - R0) * r

      if (r <= PAPER_SPAN) {
        // Рулон ведёт кромку бумаги от карниза к плинтусу
        const rp = r / PAPER_SPAN
        cy = centerAt(PAPER_TOP + (PAPER_BOTTOM - PAPER_TOP) * rp, radius)
      } else {
        // Полоса докатана до плинтуса и отрезана — рулон уносят вниз,
        // под уровень пола, где его прячет сам пол. Так полоса
        // заканчивается без хлопка исчезновения
        const k = (r - PAPER_SPAN) / (1 - PAPER_SPAN)
        const from = centerAt(PAPER_BOTTOM, radius)
        cy = from + (-radius * 1.4 - from) * k
      }

      spin =
        si * SPIN_PER_STRIP +
        (PAPER.height / (R1 - R0)) * Math.log(radius / R0)
    }

    rollMesh.scale.set(radius, 1, radius)
    roll.position.set(x, cy, -ROOM.depth / 2 + radius + 0.02)
    rollMesh.rotation.y = spin
    // Пока рулон за потолком или под полом, тень с него снимаем: сам он
    // не виден, а пятно от него на потолке выдало бы его присутствие
    rollMesh.castShadow = cy > 0.01 && cy < ROOM.height - 0.01
  }

  const clampIndex = (i: number) =>
    Math.min(papers.length - 1, Math.max(0, i))

  /** Нижняя коллекция, верхняя и доля, на которую верхняя проступила. */
  function mix(from: number, to: number, blend: number) {
    const lo = clampIndex(from)
    const hi = clampIndex(to)

    // Подмена карт у одного материала вместо пересоздания меша.
    // Текстуры уже в памяти, меняются только ссылки.
    if (lo !== current) {
      current = lo
      copyMaps(material, papers[lo]!.material)
      copyMaps(rollMat, papers[lo]!.material)
    }

    const on = blend > 0.001 && hi !== lo
    fadeMesh.visible = on
    if (!on) return

    if (hi !== fading) {
      fading = hi
      copyMaps(fadeMat, papers[hi]!.material)
    }
    fadeMat.opacity = Math.min(1, blend)
  }

  layout()

  return {
    group,

    setProgress(w: number) {
      progress = Math.min(1, Math.max(0, w))
      layout()
    },

    setCollection(index: number) {
      mix(index, index, 0)
    },

    setMix: mix,

    setPaper(p: PaperParams) {
      uniforms.uRoughFloor.value = p.roughFloor
      uniforms.uSpecAA.value = p.specAA
      for (const m of [material, fadeMat, rollMat]) {
        m.normalScale.set(p.normalScale, p.normalScale)
      }
    },


    update(time: number) {
      uniforms.uTime.value = time
    },
  }
}

/**
 * Перенос карт с одного материала на другой. Металлик есть не у всех
 * коллекций, поэтому его отсутствие надо гасить явно — иначе лён унаследует
 * зеркало от дамаска.
 */
function copyMaps(
  target: THREE.MeshStandardMaterial,
  src: THREE.MeshStandardMaterial,
): void {
  target.map = src.map
  target.normalMap = src.normalMap
  target.roughnessMap = src.roughnessMap
  target.metalnessMap = src.metalnessMap ?? null
  target.metalness = src.metalnessMap ? 1 : 0
  target.needsUpdate = true
}

/**
 * Врезка в стандартный шейдер: полосы, порядок раскатки и живой нижний край.
 *
 * Стыка нет сознательно: заказчик клеит без стыков и хочет видеть это здесь.
 */
function patchStripShader(
  material: THREE.MeshStandardMaterial,
  uniforms: Record<string, { value: number }>,
): void {
  material.onBeforeCompile = (shader) => {
    for (const [k, v] of Object.entries(uniforms)) shader.uniforms[k] = v
    // Затенение стыков — то же, что у штукатурки: иначе оклеенная стена
    // окажется единственной поверхностью в комнате без углов
    injectAO(shader)

    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec2 vWallUv;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n  vWallUv = uv;')

    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        varying vec2 vWallUv;
        uniform float uProgress, uTime, uStrips, uCarry, uSpan;
        uniform float uRoughFloor, uSpecAA;
        float stripReveal(float si) {
          float slot = 1.0 / uStrips;
          float local = (uProgress - si * slot) / slot;
          float r = (local - uCarry) / (1.0 - uCarry);
          // uSpan: кромка добегает до плинтуса раньше, чем рулон
          // заканчивает ход — остаток хода он уже пустой
          return clamp(r / uSpan, 0.0, 1.0);
        }`,
      )
      // Порог шероховатости: карта может уходить в зеркало, а зеркальная
      // стена в комнате — это не дорого, это ошибка
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        roughnessFactor = max(roughnessFactor, uRoughFloor);`,
      )
      // Сглаживание блеска. Чем сильнее нормаль пляшет в пределах одного
      // пикселя, тем матовее считаем поверхность. Без этого металлик вблизи
      // рябит: фильтр усредняет нормаль до плоской, а шероховатость
      // остаётся низкой, и каждый тексел ловит свой блик
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        float nAA = length(fwidth(normal)) * uSpecAA;
        roughnessFactor = clamp(max(roughnessFactor, nAA), 0.0, 1.0);`,
      )
      .replace(
        '#include <clipping_planes_fragment>',
        `#include <clipping_planes_fragment>
        float sF = vWallUv.x * uStrips;
        float si = floor(sF);
        float lx = fract(sF);
        float rev = stripReveal(si);

        // Нижний край чуть колышется, пока полоса опускается,
        // и успокаивается, когда она легла
        float wave = sin(lx * 11.0 + uTime * 2.1 + si) * 0.007
                   * (1.0 - rev) * step(0.0001, rev);

        if (vWallUv.y < 1.0 - rev + wave) discard;`,
      )
  }
  material.needsUpdate = true
}
