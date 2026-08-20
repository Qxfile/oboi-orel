/**
 * Прелоадер. Технически неизбежен: три набора PBR-карт, HDRI и геометрия
 * не появятся мгновенно, а сцена, проступающая недогруженной, убивает
 * первый кадр.
 *
 * Показанный прогресс всегда догоняет реальный плавно — резкие скачки
 * счётчика читаются как «сайт тормозит», даже когда он не тормозит.
 */
export interface Preloader {
  setProgress(value: number): void
  done(): Promise<void>
}

export function createPreloader(): Preloader {
  const root = document.querySelector<HTMLElement>('[data-preloader]')
  const fill = document.querySelector<HTMLElement>('[data-preloader-fill]')
  const count = document.querySelector<HTMLElement>('[data-preloader-count]')

  let target = 0
  let shown = 0
  let raf = 0

  const tick = () => {
    shown += (target - shown) * 0.12
    if (Math.abs(target - shown) < 0.001) shown = target

    if (fill) fill.style.transform = `scaleX(${shown})`
    if (count) count.textContent = String(Math.round(shown * 100))

    raf = requestAnimationFrame(tick)
  }
  raf = requestAnimationFrame(tick)

  return {
    setProgress(value: number) {
      target = Math.max(target, Math.min(1, Math.max(0, value)))
    },

    done() {
      target = 1
      return new Promise<void>((resolve) => {
        // ждём, пока показанный счётчик реально доедет до 100
        const wait = () => {
          if (shown > 0.995) {
            cancelAnimationFrame(raf)
            if (fill) fill.style.transform = 'scaleX(1)'
            if (count) count.textContent = '100'
            root?.setAttribute('data-done', 'true')
            setTimeout(resolve, 900)
          } else {
            requestAnimationFrame(wait)
          }
        }
        wait()
      })
    },
  }
}
