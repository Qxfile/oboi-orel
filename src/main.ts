import './styles/tokens.css'
import './styles/base.css'
import './styles/layout.css'
import './styles/ui.css'

import { initScroll, ScrollTrigger } from './core/scroll'
import { initViewport } from './core/viewport'
import { frameKind, webglSupported } from './core/profile'
import { ACT_HEIGHTS, applyActHeights, makeTimeline } from './core/timeline'
import { initTheme } from './core/theme'
import { renderContent } from './ui/content'
import { createPreloader } from './ui/preloader'
import { initCursor } from './ui/cursor'
import { createStage } from './scene'

async function boot() {
  // Размер кадра и профиль — раньше всего остального: от них зависят
  // и высоты актов в CSS, и карта скролла, и набор кадров камеры
  initViewport()
  const heights = ACT_HEIGHTS[frameKind()]
  applyActHeights(heights)
  const timeline = makeTimeline(heights)

  const preloader = createPreloader()

  renderContent()
  initCursor()

  // Прелоадер ждёт ТОЛЬКО шрифты. Заголовки набраны антиквой, и подмена
  // на системный шрифт в момент показа выглядит как поломка.
  //
  // А вот ждать за ними ассеты сцены незачем, и это не оптимизация,
  // а исправление: акт 0 — чистый HTML, ему не нужен ни один байт из
  // 17 МБ. Раньше человек с телефона смотрел на счётчик 14–27 секунд
  // по 4G и закрывал вкладку, не увидев ни строчки текста. Теперь
  // прелоадер — ворота в сцену, а не шлагбаум на входе на сайт.
  preloader.setProgress(0.5)
  await document.fonts.ready

  initScroll()
  initTheme(timeline)

  const canvas = document.querySelector<HTMLCanvasElement>('[data-stage-canvas]')
  const stageEl = document.querySelector<HTMLElement>('[data-stage]')

  let scene: Promise<void> = Promise.resolve()

  if (canvas && stageEl && webglSupported()) {
    // Пока сцена собирается, её место держит заглушка с тонкой шкалой.
    // Она нужна ровно на случай, когда человек долистал до сцены раньше,
    // чем она догрузилась: пустой экран читался бы как поломка
    const gauge = document.querySelector<HTMLElement>('[data-scene-gauge]')

    const stage = createStage(canvas, {
      timeline,
      onProgress: (v) => gauge?.style.setProperty('--p', String(v)),
    })

    ScrollTrigger.create({
      trigger: stageEl,
      start: 'top top',
      end: 'bottom bottom',
      scrub: true,
      onUpdate: (self) => stage.setProgress(self.progress),
      onToggle: (self) => stage.setActive(self.isActive),
    })

    scene = stage.ready.then(() => {
      document.querySelector('[data-stage-placeholder]')?.remove()
    })
  } else {
    // Полной статичной версии сознательно нет — это была бы третья
    // версия сайта в поддержке. Вместо неё сцена схлопывается в один
    // кадр, а текст актов остаётся на месте и читается поверх него
    document.documentElement.dataset.fallback = 'true'
  }

  preloader.setProgress(1)
  await preloader.done()
  ScrollTrigger.refresh()

  await scene
  ScrollTrigger.refresh()
}

boot()
