import * as THREE from 'three'
import { site } from '../site.config'

/**
 * Физический размер тайла обоев по умолчанию, метры.
 * Сознательно НЕ привязан к ширине рулона: рулон стал метровым, а масштаб
 * фактуры от этого меняться не должен — плетение выросло бы вдвое.
 */
const DEFAULT_TILE_M = 0.53

export interface WallpaperMaterial {
  id: string
  material: THREE.MeshStandardMaterial
  /** Физический размер одного тайла в метрах */
  tileM: number
}

/**
 * Материал обоев. Вся «дороговизна» живёт в roughnessMap: матовый фон и
 * шелковистый орнамент. Читается только при низком касательном свете —
 * поэтому вечерний акт не украшение, а техническое условие.
 */
export function loadWallpaper(
  id: string,
  manager: THREE.LoadingManager,
): WallpaperMaterial {
  const dir = `${import.meta.env.BASE_URL}assets/wallpaper/${id}`
  const collection = site.collections.find((c) => c.id === id)
  const tileM =
    collection && collection.repeatCm > 0
      ? collection.repeatCm / 100
      : DEFAULT_TILE_M

  const load = (name: string, srgb = false) => {
    const t = new THREE.TextureLoader(manager).load(`${dir}/${name}.webp`)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    // Максимум, который умеет железо (three сам обрежет по возможностям):
    // на косом взгляде вдоль стены дешевле всего борется с рябью
    t.anisotropy = 16
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    return t
  }

  const material = new THREE.MeshStandardMaterial({
    map: load('albedo', true),
    normalMap: load('normal'),
    roughnessMap: load('roughness'),
    roughness: 1,
    metalness: 1,
    envMapIntensity: 1,
  })

  // metalness есть не у всех: у льна и ботаники печать без металлика
  if (id === 'damasco' || id === 'marmo') {
    material.metalnessMap = load('metalness')
  } else {
    material.metalness = 0
  }

  material.normalScale.set(1, 1)

  return { id, material, tileM }
}

/** Настроить повтор текстуры под физический размер поверхности. */
export function fitRepeat(
  m: WallpaperMaterial,
  widthM: number,
  heightM: number,
): void {
  const rx = widthM / m.tileM
  const ry = heightM / m.tileM
  for (const t of [
    m.material.map,
    m.material.normalMap,
    m.material.roughnessMap,
    m.material.metalnessMap,
  ]) {
    if (t) t.repeat.set(rx, ry)
  }
}

/**
 * Карты штукатурки: только рельеф и шероховатость, без цвета.
 * Тон стены задаётся в коде — так палитра комнаты остаётся управляемой.
 */
export function loadPlasterMaps(manager: THREE.LoadingManager): {
  normalMap: THREE.Texture
  roughnessMap: THREE.Texture
} {
  const load = (name: string) => {
    const t = new THREE.TextureLoader(manager).load(`${import.meta.env.BASE_URL}assets/plaster/${name}.webp`)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.anisotropy = 16
    return t
  }
  return { normalMap: load('normal'), roughnessMap: load('roughness') }
}

/**
 * Развёртка плоскости в метрах: UV множатся на размер в тайлах.
 *
 * Нужно потому, что стены собраны из кусков разного размера, а материал
 * у них один. С общим repeat на текстуре зерно на маленьком куске под окном
 * оказалось бы крупнее, чем на стене рядом, и стык стал бы виден.
 */
export function tileUv(
  geo: THREE.BufferGeometry,
  widthM: number,
  heightM: number,
  tileM = 1.7,
): void {
  const uv = geo.attributes.uv as THREE.BufferAttribute | undefined
  if (!uv) return
  for (let i = 0; i < uv.count; i++) {
    uv.setXY(i, uv.getX(i) * (widthM / tileM), uv.getY(i) * (heightM / tileM))
  }
  uv.needsUpdate = true
}

export function loadFloorMaterial(
  manager: THREE.LoadingManager,
): THREE.MeshStandardMaterial {
  const load = (name: string, srgb = false) => {
    const t = new THREE.TextureLoader(manager).load(`${import.meta.env.BASE_URL}assets/floor/${name}.webp`)
    t.wrapS = t.wrapT = THREE.RepeatWrapping
    t.repeat.set(4, 3.2)
    t.anisotropy = 8
    if (srgb) t.colorSpace = THREE.SRGBColorSpace
    return t
  }
  return new THREE.MeshStandardMaterial({
    map: load('albedo', true),
    normalMap: load('normal'),
    roughnessMap: load('roughness'),
    roughness: 1,
    metalness: 0,
  })
}
