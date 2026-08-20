/**
 * Курсор намеренно сдержанный: точка, без магнитных эффектов и без
 * инерции по позиции. На чужом трекпаде любое «залипание» читается
 * как тормоза сайта, а показ идёт с ноутбука.
 */
export function initCursor(): void {
  if (!window.matchMedia('(hover: hover) and (pointer: fine)').matches) return

  const dot = document.querySelector<HTMLElement>('[data-cursor]')
  if (!dot) return

  document.documentElement.classList.add('cursor-on')
  dot.dataset.idle = 'true'

  let x = 0
  let y = 0
  let raf = 0

  const draw = () => {
    dot.style.transform = `translate3d(${x}px, ${y}px, 0)`
    raf = 0
  }

  window.addEventListener(
    'pointermove',
    (e) => {
      x = e.clientX
      y = e.clientY
      dot.dataset.idle = 'false'
      if (!raf) raf = requestAnimationFrame(draw)
    },
    { passive: true },
  )

  document.addEventListener('pointerover', (e) => {
    const t = e.target as Element | null
    dot.dataset.hot = String(!!t?.closest('a, button, [data-hot]'))
  })

  document.addEventListener('pointerleave', () => {
    dot.dataset.idle = 'true'
  })
}
