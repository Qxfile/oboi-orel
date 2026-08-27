import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { track } from './timeline'
import type { Timeline } from './timeline'

type Palette = Record<string, number[]>

/** Токены, которые едут от дня к вечеру. Порядок значения не имеет. */
const CHANNELS = ['surface', 'surface-2', 'ink', 'ink-soft', 'accent'] as const
const SCALARS = ['hairline-a'] as const

function readPalette(el: Element): Palette {
  const cs = getComputedStyle(el)
  const out: Palette = {}
  for (const name of CHANNELS) {
    out[name] = cs
      .getPropertyValue(`--${name}`)
      .trim()
      .split(/\s+/)
      .map(Number)
  }
  for (const name of SCALARS) {
    out[name] = [Number(cs.getPropertyValue(`--${name}`).trim())]
  }
  return out
}

const lerp = (a: number, b: number, t: number) => a + (b - a) * t

/**
 * Светлое → тёмное. Не смена палитры ради красоты: в 3D-сцене в этот же
 * момент садится солнце, и HTML просто едет за светом в кадре.
 */
export function initTheme(timeline: Timeline): void {
  const probe = document.createElement('div')
  probe.className = 'theme-target-evening'
  probe.style.cssText = 'position:absolute;visibility:hidden;pointer-events:none'
  document.body.appendChild(probe)

  const day = readPalette(document.documentElement)
  const evening = readPalette(probe)
  probe.remove()

  const root = document.documentElement
  const state = { t: 0 }

  const apply = () => {
    const t = state.t
    for (const name of CHANNELS) {
      const a = day[name]!
      const b = evening[name]!
      const rgb = a.map((v, i) => Math.round(lerp(v, b[i] ?? v, t)))
      root.style.setProperty(`--${name}`, rgb.join(' '))
    }
    for (const name of SCALARS) {
      root.style.setProperty(
        `--${name}`,
        lerp(day[name]![0]!, evening[name]![0]!, t).toFixed(3),
      )
    }
  }

  const stage = document.querySelector<HTMLElement>('[data-stage]')
  if (!stage) return

  // Темнеет ровно на том же отрезке, что и закат в 3D. Отрезок один
  // на оба слоя и живёт в core/timeline.ts — разъехавшись, они сразу
  // выдают, что HTML и сцена живут отдельными жизнями
  ScrollTrigger.create({
    trigger: stage,
    start: 'top top',
    end: 'bottom bottom',
    scrub: true,
    onUpdate: (self) => {
      state.t = track(self.progress, timeline.sunset.from, timeline.sunset.to)
      apply()
    },
  })

  apply()
}
