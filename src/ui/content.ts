import { site } from '../site.config'

/**
 * Весь текст, привязанный к идентичности магазина, приходит из site.config.ts.
 * Подмена демо на реального заказчика не должна требовать правки разметки.
 */
export function renderContent(): void {
  const { brand, showroom, collections } = site

  document.querySelectorAll('[data-brand-mark]').forEach((el) => {
    el.textContent = brand.name
  })

  document.querySelectorAll('[data-brand-caption]').forEach((el) => {
    el.textContent = `${brand.tagline} · ${brand.city}`
  })

  document.querySelectorAll('[data-brand-city]').forEach((el) => {
    el.textContent = brand.city
  })

  document.querySelectorAll('[data-samples]').forEach((el) => {
    el.textContent = String(showroom.samplesCount)
  })

  const brandEl = document.querySelector<HTMLElement>('[data-brand]')
  if (brandEl) brandEl.dataset.placeholder = String(brand.isPlaceholder)

  document.title = brand.isPlaceholder
    ? `${brand.tagline} — демо`
    : `${brand.name} — ${brand.tagline}, ${brand.city}`

  // ── Коллекции ────────────────────────────────────────────
  const list = document.querySelector<HTMLElement>('[data-collections]')
  if (list) {
    list.innerHTML = collections
      .map(
        (c) => `
        <article class="collection">
          <p class="collection__origin">${c.origin}</p>
          <h3 class="collection__name">${c.name}</h3>
          <p class="collection__character">${c.character}</p>
        </article>`,
      )
      .join('')
  }

  // ── Факты о шоуруме ──────────────────────────────────────
  // Карточка коллекции в макро-акте: на экране в этот момент именно она,
  // последняя в восхождении
  const plate = document.querySelector<HTMLElement>('[data-final-collection]')
  const finale = collections[collections.length - 1]
  if (plate && finale) {
    plate.innerHTML = `
      <p class="plate__origin">${finale.origin}</p>
      <p class="plate__name">${finale.name}</p>
      <p class="plate__character">${finale.character}</p>`
  }

  const facts = document.querySelector<HTMLElement>('[data-facts]')
  if (facts) {
    const rows: [string, string][] = [
      ['Адрес', showroom.address],
      ['Часы', showroom.hours],
      ['Телефон', showroom.phone],
      ['Образцов в зале', String(showroom.samplesCount)],
    ]
    facts.innerHTML = rows
      .map(
        ([k, v]) => `
        <div class="fact">
          <span class="fact__key">${k}</span>
          <span class="fact__value">${v}</span>
        </div>`,
      )
      .join('')
  }

  // ── Целевое действие ─────────────────────────────────────
  // Формы нет сознательно: на демо её обязательно нажмут, а отправлять
  // некуда. Обе кнопки работают без бэкенда.
  const actions = document.querySelector<HTMLElement>('[data-actions]')
  if (actions) {
    const wa = `https://wa.me/${showroom.whatsapp}?text=${encodeURIComponent(
      showroom.whatsappText,
    )}`
    actions.innerHTML = `
      <a class="btn btn--primary" href="${showroom.routeUrl}" target="_blank" rel="noopener">
        Построить маршрут
      </a>
      <a class="btn btn--ghost" href="${wa}" target="_blank" rel="noopener">
        Написать в WhatsApp
      </a>`
  }
}
