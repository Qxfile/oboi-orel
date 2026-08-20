import * as THREE from 'three'

/**
 * Дешёвое затенение стыков.
 *
 * В реальной комнате углы, стык со стеной и низ у пола всегда темнее:
 * туда просто попадает меньше отражённого света. Без этого любая коробка
 * выглядит склеенной из бумаги — ровно то, что и было видно на кадре.
 *
 * Честный способ — SSAO отдельным проходом, но он стоит кадра и тянет
 * за собой композер. Здесь комната — коробка с известными размерами,
 * поэтому затенение считается аналитически: по расстоянию до пола,
 * потолка и боковых стен.
 *
 * Хитрость в исключении собственной плоскости. У стены по X расстояние
 * до стены по X равно нулю на всей её площади, и без исключения она
 * потемнела бы целиком. Поэтому к расстоянию прибавляется большое число,
 * взвешенное нормалью: своя ось перестаёт участвовать.
 */

export interface AoUniforms {
  uRoom: { value: THREE.Vector3 }
  uAoStrength: { value: number }
}

/** Один объект на всё приложение: юниформы кладутся в шейдеры по ссылке. */
export const aoUniforms: AoUniforms = {
  uRoom: { value: new THREE.Vector3(1, 1, 1) },
  uAoStrength: { value: 1 },
}

export function configureRoomAO(width: number, height: number, depth: number): void {
  aoUniforms.uRoom.value.set(width, height, depth)
}

export function setAoStrength(v: number): void {
  aoUniforms.uAoStrength.value = v
}

const VERT_DECL = `
varying vec3 vAoPos;
varying vec3 vAoNrm;
`

const VERT_BODY = `
  vAoPos = (modelMatrix * vec4(position, 1.0)).xyz;
  vAoNrm = normalize(mat3(modelMatrix) * normal);
`

const FRAG_DECL = `
varying vec3 vAoPos;
varying vec3 vAoNrm;
uniform vec3 uRoom;
uniform float uAoStrength;

float roomAO() {
  vec3 n = abs(normalize(vAoNrm));
  // +10 по своей оси выключает собственную плоскость поверхности
  float dx = (uRoom.x * 0.5 - abs(vAoPos.x)) + n.x * 10.0;
  float dz = (uRoom.z * 0.5 - abs(vAoPos.z)) + n.z * 10.0;
  float dFloor = vAoPos.y + n.y * 10.0;
  float dCeil = (uRoom.y - vAoPos.y) + n.y * 10.0;

  float k = 1.0;
  k *= mix(0.82, 1.0, smoothstep(0.0, 0.55, dx));
  k *= mix(0.82, 1.0, smoothstep(0.0, 0.55, dz));
  k *= mix(0.74, 1.0, smoothstep(0.0, 0.70, dFloor));
  k *= mix(0.90, 1.0, smoothstep(0.0, 0.40, dCeil));
  return mix(1.0, k, uAoStrength);
}
`

/** Врезка в уже разобранный шейдер. Зовётся внутри onBeforeCompile. */
export function injectAO(shader: {
  vertexShader: string
  fragmentShader: string
  uniforms: Record<string, unknown>
}): void {
  shader.uniforms.uRoom = aoUniforms.uRoom
  shader.uniforms.uAoStrength = aoUniforms.uAoStrength

  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', `#include <common>${VERT_DECL}`)
    .replace('#include <begin_vertex>', `#include <begin_vertex>${VERT_BODY}`)

  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>${FRAG_DECL}`)
    .replace(
      '#include <map_fragment>',
      `#include <map_fragment>
      diffuseColor.rgb *= roomAO();`,
    )
}

/** Для обычных материалов, у которых нет своей врезки. */
export function patchAO(material: THREE.Material): void {
  material.onBeforeCompile = (shader) => injectAO(shader)
  material.needsUpdate = true
}
