import Lenis from 'lenis'
import { gsap } from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'

gsap.registerPlugin(ScrollTrigger)

/**
 * Адресная строка мобильного браузера схлопывается при скролле вниз
 * и разворачивается при скролле вверх, и каждый раз стреляет `resize`.
 * По умолчанию ScrollTrigger отвечает на это полным refresh — то есть
 * пересчётом всех триггеров посреди движения, с риском прыжка позиции.
 * Флаг гасит именно этот случай, не трогая настоящие ресайзы.
 */
ScrollTrigger.config({ ignoreMobileResize: true })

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

    // На таче Lenis раньше не работал вообще, и телефон недополучал ту
    // самую половину ощущения «дорого». Вторая, более грубая беда: один
    // резкий флик покрывает несколько экранов, а сцена — это 520svh
    // прокрутки со скрабом без сглаживания. Всю режиссуру можно было
    // проскочить за секунду.
    //
    // syncTouch отдаёт тач той же инерции, что и колесо: текст и сцена
    // едут одним кадром, скорость под контролем. Множитель ниже единицы
    // укорачивает бросок пальца — иначе на телефоне пролистывается
    // заметно больше, чем на десктопе одним движением.
    syncTouch: true,
    touchMultiplier: 0.85,
  })

  lenis.on('scroll', ScrollTrigger.update)

  gsap.ticker.add((time) => lenis.raf(time * 1000))
  gsap.ticker.lagSmoothing(0)

  return lenis
}

export { gsap, ScrollTrigger }
