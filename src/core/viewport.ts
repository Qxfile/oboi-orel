/**
 * Размер кадра — одно место, откуда его берут рендерер и камера.
 *
 * Зачем отдельный модуль. На телефоне адресная строка схлопывается при
 * скролле вниз и разворачивается при скролле вверх, и каждый раз стреляет
 * `resize`. Если брать размер напрямую из `window.innerHeight`, то всю
 * дорогу пересоздаются буферы рендера, едет `camera.aspect`, а заодно
 * ScrollTrigger дёргает refresh. Кадр «дышит» весь просмотр.
 *
 * Поэтому высота замораживается по БОЛЬШОМУ вьюпорту (lvh) — тому,
 * который при спрятанной панели. При развёрнутой панели низ кадра уходит
 * под неё примерно на 60 px: туда сознательно не ставится ничего важного,
 * подписи актов живут в нижней трети, но выше этой зоны.
 *
 * На устройстве с мышью замораживать нечего: там resize всегда осмысленный,
 * и кадр честно следует за окном.
 */

export interface Frame {
  width: number
  height: number
  aspect: number
}

/** Высоту меряем пробником: 100lvh в JS иначе не достать. */
function measure(): Frame {
  const probe = document.createElement('div')
  probe.style.cssText =
    'position:fixed;top:0;left:0;width:100vw;height:100lvh;' +
    'visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)
  const r = probe.getBoundingClientRect()
  probe.remove()

  // Пробник может вернуть ноль до первой раскладки — тогда берём окно
  const width = Math.round(r.width) || window.innerWidth
  const height = Math.round(r.height) || window.innerHeight
  return { width, height, aspect: width / height }
}

let current: Frame = { width: 0, height: 0, aspect: 1 }
const listeners = new Set<(f: Frame) => void>()

/**
 * На тач-устройстве высота заморожена, и пересчёт делается только когда
 * поменялась ШИРИНА. Адресная строка меняет одну высоту — по этому
 * признаку поворот экрана и отличается от её схлопывания.
 */
const stable = matchMedia('(pointer: coarse)').matches

export function initViewport(): Frame {
  current = measure()

  addEventListener(
    'resize',
    () => {
      if (stable && window.innerWidth === current.width) return
      const next = measure()
      if (next.width === current.width && next.height === current.height) return
      current = next
      for (const cb of listeners) cb(current)
    },
    { passive: true },
  )

  return current
}

export function viewport(): Frame {
  return current
}

export function onViewportChange(cb: (f: Frame) => void): void {
  listeners.add(cb)
}
