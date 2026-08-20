import Lenis from 'lenis'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

/**
 * Инерционный скролл. Половина ощущения «дорого» на таких сайтах —
 * именно это, а не анимации.
 *
 * Lenis крутится из тикера GSAP (а не из своего rAF), иначе скролл и
 * анимации живут в разных кадрах и скраб дёргается.
 */
export function initScroll(): Lenis {
  const lenis = new Lenis({
    duration: 1.15,
    easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
    wheelMultiplier: 0.9,
    syncTouch: false,
  })

  lenis.on('scroll', ScrollTrigger.update)

  gsap.ticker.add((time) => lenis.raf(time * 1000))
  gsap.ticker.lagSmoothing(0)

  return lenis
}

export { gsap, ScrollTrigger }
