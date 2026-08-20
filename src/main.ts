import './styles/tokens.css'
import './styles/base.css'
import './styles/layout.css'
import './styles/ui.css'

import { initScroll, ScrollTrigger } from './core/scroll'
import { initTheme } from './core/theme'
import { renderContent } from './ui/content'
import { createPreloader } from './ui/preloader'
import { initCursor } from './ui/cursor'
import { createStage } from './scene'

async function boot() {
  const preloader = createPreloader()

  renderContent()
  initCursor()

  // Шрифты — часть первого кадра: заголовки набраны антиквой, и подмена
  // на системный шрифт в момент показа выглядит как поломка.
  preloader.setProgress(0.1)
  await document.fonts.ready
  preloader.setProgress(0.2)

  initScroll()
  initTheme()

  const canvas = document.querySelector<HTMLCanvasElement>('[data-stage-canvas]')
  const stageEl = document.querySelector<HTMLElement>('[data-stage]')

  if (canvas && stageEl) {
    // Ассеты сцены — основной вес загрузки, поэтому им отдана
    // большая часть шкалы прелоадера
    const stage = createStage(canvas, {
      onProgress: (v) => preloader.setProgress(0.2 + v * 0.75),
    })

    ScrollTrigger.create({
      trigger: stageEl,
      start: 'top top',
      end: 'bottom bottom',
      scrub: true,
      onUpdate: (self) => stage.setProgress(self.progress),
      onToggle: (self) => stage.setActive(self.isActive),
    })

    await stage.ready
    document.querySelector('[data-stage-placeholder]')?.remove()
  }

  preloader.setProgress(1)
  await preloader.done()
  ScrollTrigger.refresh()
}

boot()
