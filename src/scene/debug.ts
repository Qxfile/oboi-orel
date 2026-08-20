import type { LightParams } from './lighting'
import type { PaperParams } from './wall'

/**
 * Панель отладки. Нужна потому, что подбор света вслепую через переписку —
 * это десятки итераций. Здесь значения крутятся руками, а кнопка внизу
 * копирует их в буфер: найденные числа возвращаются в код одной вставкой.
 *
 * Открывается клавишей D. В сборку попадает, но по умолчанию скрыта —
 * на показе о ней никто не узнает.
 */

interface Field {
  key: keyof LightParams
  label: string
  min?: number
  max?: number
  step?: number
  color?: boolean
}

const FIELDS: Field[] = [
  { key: 'exposure', label: 'Экспозиция', min: 0.3, max: 2.5, step: 0.01 },
  { key: 'envDay', label: 'Окружение · день', min: 0, max: 3, step: 0.01 },
  { key: 'envEvening', label: 'Окружение · вечер', min: 0, max: 2, step: 0.01 },
  { key: 'sunDay', label: 'Солнце · день', min: 0, max: 10, step: 0.05 },
  { key: 'sunEvening', label: 'Солнце · вечер', min: 0, max: 10, step: 0.05 },
  { key: 'windowDay', label: 'Окно · день', min: 0, max: 20, step: 0.1 },
  { key: 'windowEvening', label: 'Окно · вечер', min: 0, max: 10, step: 0.05 },
  { key: 'lampEvening', label: 'Торшер · вечер', min: 0, max: 30, step: 0.1 },
  { key: 'macro', label: 'Свет макро-акта', min: 0, max: 60, step: 0.5 },
  { key: 'shadowNormalBias', label: 'Тень · сдвиг', min: 0, max: 0.3, step: 0.005 },
  { key: 'shadowRadius', label: 'Тень · мягкость', min: 0, max: 8, step: 0.1 },
  { key: 'bgDay', label: 'За окном · день', min: 0, max: 8, step: 0.05 },
  { key: 'bgEvening', label: 'За окном · вечер', min: 0, max: 4, step: 0.05 },
  { key: 'bgBlur', label: 'Размытие за окном', min: 0, max: 1, step: 0.01 },
  { key: 'sunColorDay', label: 'Цвет солнца · день', color: true },
  { key: 'sunColorEvening', label: 'Цвет солнца · вечер', color: true },
  { key: 'windowColorDay', label: 'Цвет окна · день', color: true },
  { key: 'windowColorEvening', label: 'Цвет окна · вечер', color: true },
]

interface PaperField {
  key: keyof PaperParams
  label: string
  min: number
  max: number
  step: number
}

const PAPER_FIELDS: PaperField[] = [
  { key: 'normalScale', label: 'Рельеф', min: 0, max: 2, step: 0.05 },
  { key: 'roughFloor', label: 'Матовость минимум', min: 0, max: 0.8, step: 0.01 },
  { key: 'specAA', label: 'Сглаживание блеска', min: 0, max: 4, step: 0.05 },
]

export interface CameraShot {
  pos: [number, number, number]
  look: [number, number, number]
  fov: number
}

export interface DebugPanel {
  setTimeReadout(t: number): void
  setPasteReadout(w: number): void
  setCameraReadout(): void
  /** Что сейчас на стене: нижняя коллекция, верхняя и доля перехода */
  setCollectionReadout(from: string, to: string, blend: number): void
}

export interface DebugOptions {
  params: LightParams
  onChange: () => void
  onTime: (t: number) => void
  onPaste: (w: number) => void
  onFreeCam: (on: boolean) => void
  paper: PaperParams
  onPaper: () => void
  readCamera: () => CameraShot
  setFov: (v: number) => void
}

export function createDebugPanel(o: DebugOptions): DebugPanel {
  const { params, onChange, onTime } = o
  const el = document.createElement('div')
  el.className = 'debug'
  el.innerHTML = `
    <div class="debug__head">
      <b>свет</b><span>D — скрыть</span>
    </div>
    <label class="debug__row">
      <span>Оклейка <i data-paste-val>0.00</i></span>
      <input type="range" min="0" max="1" step="0.005" value="0" data-paste />
    </label>
    <div class="debug__row">
      <span>Коллекция <i data-coll-val>—</i></span>
    </div>
    <label class="debug__row debug__row--wide">
      <span>Время суток <i data-time-val>0.00</i></span>
      <input type="range" min="0" max="1" step="0.005" value="0" data-time />
    </label>
    <div data-fields></div>

    <div class="debug__head" style="margin-top:1.2rem">
      <b>обои</b><span>поверхность</span>
    </div>
    <div data-paper-fields></div>

    <button class="debug__copy" data-copy>Скопировать настройки</button>

    <div class="debug__head" style="margin-top:1.2rem">
      <b>камера</b><span>F — облёт</span>
    </div>
    <label class="debug__row debug__check">
      <input type="checkbox" data-freecam />
      <span>Свободный облёт мышью</span>
    </label>
    <label class="debug__row">
      <span>Угол обзора <i data-fov-val>40</i></span>
      <input type="range" min="18" max="75" step="0.5" value="40" data-fov />
    </label>
    <pre class="debug__shot" data-shot></pre>
    <button class="debug__copy" data-copy-cam>Снять кадр и скопировать</button>
    <div class="debug__note" data-note></div>`

  const fields = el.querySelector<HTMLElement>('[data-fields]')!

  for (const f of FIELDS) {
    const row = document.createElement('label')
    row.className = 'debug__row'
    if (f.color) {
      row.innerHTML = `<span>${f.label}</span>
        <input type="color" value="${params[f.key]}" />`
    } else {
      row.innerHTML = `<span>${f.label} <i>${params[f.key]}</i></span>
        <input type="range" min="${f.min}" max="${f.max}" step="${f.step}"
               value="${params[f.key]}" />`
    }
    const input = row.querySelector('input')!
    const readout = row.querySelector('i')
    input.addEventListener('input', () => {
      const v = f.color ? input.value : Number(input.value)
      ;(params as unknown as Record<string, unknown>)[f.key] = v
      if (readout) readout.textContent = String(v)
      onChange()
    })
    fields.appendChild(row)
  }

  const paperFields = el.querySelector<HTMLElement>('[data-paper-fields]')!

  for (const f of PAPER_FIELDS) {
    const row = document.createElement('label')
    row.className = 'debug__row'
    row.innerHTML = `<span>${f.label} <i>${o.paper[f.key]}</i></span>
      <input type="range" min="${f.min}" max="${f.max}" step="${f.step}"
             value="${o.paper[f.key]}" />`
    const input = row.querySelector('input')!
    const readout = row.querySelector('i')!
    input.addEventListener('input', () => {
      const v = Number(input.value)
      o.paper[f.key] = v
      readout.textContent = String(v)
      o.onPaper()
    })
    paperFields.appendChild(row)
  }

  const timeInput = el.querySelector<HTMLInputElement>('[data-time]')!
  const timeVal = el.querySelector<HTMLElement>('[data-time-val]')!
  timeInput.addEventListener('input', () => {
    const v = Number(timeInput.value)
    timeVal.textContent = v.toFixed(2)
    onTime(v)
  })

  const pasteInput = el.querySelector<HTMLInputElement>('[data-paste]')!
  const pasteVal = el.querySelector<HTMLElement>('[data-paste-val]')!
  pasteInput.addEventListener('input', () => {
    const v = Number(pasteInput.value)
    pasteVal.textContent = v.toFixed(2)
    o.onPaste(v)
  })

  const collVal = el.querySelector<HTMLElement>('[data-coll-val]')!

  const note = el.querySelector<HTMLElement>('[data-note]')!
  el.querySelector<HTMLButtonElement>('[data-copy]')!.addEventListener('click', () => {
    const json = JSON.stringify({ light: params, paper: o.paper }, null, 2)
    navigator.clipboard
      .writeText(json)
      .then(() => (note.textContent = 'Скопировано — вставь это в чат'))
      .catch(() => (note.textContent = json))
  })

  document.body.appendChild(el)

  window.addEventListener('keydown', (e) => {
    if (e.key === 'd' || e.key === 'D' || e.key === 'в' || e.key === 'В') {
      el.classList.toggle('debug--open')
    }
  })

  // ── Камера ────────────────────────────────────────────
  const freeInput = el.querySelector<HTMLInputElement>('[data-freecam]')!
  const shotEl = el.querySelector<HTMLElement>('[data-shot]')!
  const fovInput = el.querySelector<HTMLInputElement>('[data-fov]')!
  const fovVal = el.querySelector<HTMLElement>('[data-fov-val]')!

  const setFree = (on: boolean) => {
    freeInput.checked = on
    o.onFreeCam(on)
    el.classList.toggle('debug--freecam', on)
  }
  freeInput.addEventListener('change', () => setFree(freeInput.checked))

  fovInput.addEventListener('input', () => {
    const v = Number(fovInput.value)
    fovVal.textContent = String(v)
    o.setFov(v)
  })

  window.addEventListener('keydown', (e) => {
    if (e.key === 'f' || e.key === 'F' || e.key === 'а' || e.key === 'А') {
      setFree(!freeInput.checked)
      if (!el.classList.contains('debug--open')) el.classList.add('debug--open')
    }
  })

  el.querySelector<HTMLButtonElement>('[data-copy-cam]')!.addEventListener('click', () => {
    const c = o.readCamera()
    const line = `{ at: 0.0, pos: [${c.pos.join(', ')}], look: [${c.look.join(
      ', ',
    )}], fov: ${c.fov} },`
    navigator.clipboard
      .writeText(line)
      .then(() => (note.textContent = 'Кадр скопирован — вставь в чат'))
      .catch(() => (note.textContent = line))
  })

  return {
    setCameraReadout() {
      if (!el.classList.contains('debug--open')) return
      const c = o.readCamera()
      shotEl.textContent =
        `pos  ${c.pos.join('  ')}\n` +
        `look ${c.look.join('  ')}\n` +
        `fov  ${c.fov}`
      if (document.activeElement !== fovInput) {
        fovInput.value = String(c.fov)
        fovVal.textContent = String(c.fov)
      }
    },
    setPasteReadout(w: number) {
      if (document.activeElement !== pasteInput) {
        pasteInput.value = String(w)
        pasteVal.textContent = w.toFixed(2)
      }
    },
    setCollectionReadout(from: string, to: string, blend: number) {
      if (!el.classList.contains('debug--open')) return
      collVal.textContent =
        blend > 0.001 && to !== from
          ? `${from} → ${to} ${(blend * 100).toFixed(0)}%`
          : from
    },
    setTimeReadout(t: number) {
      // ползунок ведёт скролл, пока панель не трогают руками
      if (document.activeElement !== timeInput) {
        timeInput.value = String(t)
        timeVal.textContent = t.toFixed(2)
      }
    },
  }
}
