/**
 * <delivery-estimate> — estimated delivery date on the PDP and in the cart drawer.
 * See snippets/delivery-estimate.liquid; the rules come from Theme settings > Delivery estimate.
 *
 * Dispatch day: today when it is a dispatch day and the cut-off hasn't passed, otherwise the next dispatch day.
 * Delivery day: the dispatch day plus N working days, counting only the days the courier delivers.
 * Holidays (YYYY-MM-DD) are skipped for both.
 *
 * All of it runs on the store's clock, not the visitor's: data-utc-offset is the store's UTC offset ("+1100"), and
 * dates are handled as UTC timestamps shifted by it, so the getUTC* methods read the store's wall clock.
 *
 * Before the cut-off on a dispatch day the "countdown" message is used and refreshed every 30 seconds.
 * The element stays hidden when the settings can't be read, or (PDP) the selected variant is sold out or doesn't ship.
 */

const DAY = 86400000;
const MAX_DAYS_AHEAD = 370; // stops the day loops if the holidays list rules out every day

const dayKey = (time) => new Date(time).toISOString().slice(0, 10);
const dayNumbers = (value) => new Set((value || '').split(',').filter(Boolean).map(Number));

class DeliveryEstimate extends HTMLElement {
  connectedCallback() {
    this.abortController = new AbortController();
    const { signal } = this.abortController;

    this.message = this.querySelector('.de__message');
    this.config = this.#readConfig();
    this.available = this.dataset.available !== 'false';

    document.getElementById(this.getAttribute('form'))?.addEventListener('variant:change', (event) => {
      const variant = event.detail?.variant;
      this.available = Boolean(variant) && variant.available !== false && variant.requires_shipping !== false;
      this.#render();
    }, { signal });

    // Timers are throttled in background tabs, so catch up when the tab comes back
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this.#render();
    }, { signal });

    this.timer = setInterval(() => this.#render(), 30000);
    this.#render();
  }

  disconnectedCallback() {
    this.abortController?.abort();
    clearInterval(this.timer);
  }

  #readConfig() {
    const offset = (this.dataset.utcOffset || '').match(/^([+-])(\d{2})(\d{2})$/);
    const cutoff = (this.dataset.cutoff || '').match(/^\s*(\d{1,2})(?:[:.](\d{2}))?\s*$/);
    const transitDays = parseInt(this.dataset.transitDays, 10);
    const dispatchDays = dayNumbers(this.dataset.dispatchDays);
    const deliveryDays = dayNumbers(this.dataset.deliveryDays);

    if (!offset || !cutoff || !(transitDays >= 0) || !dispatchDays.size || !deliveryDays.size) return null;

    const cutoffMinutes = Number(cutoff[1]) * 60 + Number(cutoff[2] || 0);
    if (cutoffMinutes > 24 * 60) return null;

    return {
      offset: (offset[1] === '-' ? -1 : 1) * (Number(offset[2]) * 60 + Number(offset[3])) * 60000,
      cutoffMinutes,
      transitDays,
      dispatchDays,
      deliveryDays,
      holidays: new Set((this.dataset.holidays || '').match(/\d{4}-\d{2}-\d{2}/g) || []),
    };
  }

  // Returns { countdown, delivery }: ms left until today's cut-off (null when today's dispatch is gone) and the
  // delivery day as a UTC-midnight timestamp
  #estimate() {
    const { offset, cutoffMinutes, transitDays, dispatchDays, deliveryDays, holidays } = this.config;
    const isOpen = (days, time) => days.has(new Date(time).getUTCDay()) && !holidays.has(dayKey(time));

    const now = Date.now() + offset;
    const today = Math.floor(now / DAY) * DAY;
    const cutoffAt = today + cutoffMinutes * 60000;

    let dispatch = today;
    let countdown = null;
    let steps = 0;

    if (isOpen(dispatchDays, today) && now < cutoffAt) {
      countdown = cutoffAt - now;
    } else {
      do {
        dispatch += DAY;
        if (++steps > MAX_DAYS_AHEAD) return null;
      } while (!isOpen(dispatchDays, dispatch));
    }

    let delivery = dispatch;
    let remaining = transitDays;
    while (remaining > 0) {
      delivery += DAY;
      if (++steps > MAX_DAYS_AHEAD) return null;
      if (isOpen(deliveryDays, delivery)) remaining--;
    }

    return { countdown, delivery };
  }

  #formatCountdown(ms) {
    const minutes = Math.max(1, Math.ceil(ms / 60000));
    const hours = Math.floor(minutes / 60);
    if (hours === 0) return `${minutes}m`;
    return minutes % 60 ? `${hours}h ${minutes % 60}m` : `${hours}h`;
  }

  #formatDate(time) {
    const options = { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' };
    try {
      return new Intl.DateTimeFormat(document.documentElement.lang || undefined, options).format(time);
    } catch {
      return new Intl.DateTimeFormat(undefined, options).format(time);
    }
  }

  #render() {
    const estimate = this.config && this.available ? this.#estimate() : null;
    const template = estimate && (estimate.countdown !== null ? this.dataset.messageCountdown : this.dataset.messageDefault);

    if (!template) {
      this.hidden = true;
      return;
    }

    const html = template
      .replace(/\[countdown\]/g, () => `<strong class="de__countdown">${this.#formatCountdown(estimate.countdown ?? 0)}</strong>`)
      .replace(/\[date\]/g, () => `<strong class="de__date">${this.#formatDate(estimate.delivery)}</strong>`);

    if (this.message.innerHTML !== html) this.message.innerHTML = html;
    this.hidden = false;
  }
}

if (!window.customElements.get('delivery-estimate')) {
  window.customElements.define('delivery-estimate', DeliveryEstimate);
}
