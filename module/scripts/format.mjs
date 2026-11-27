// @ts-check
/**
 * Absolute time labels for the log. Foundry language codes such as "cn" are not BCP 47
 * locales, so they map to the locale whose calendar conventions they translate.
 */
/** @type {Record<string, string>} */
const LOCALE_ALIASES = {cn: "zh-CN", zh: "zh-CN", "zh-Hans": "zh-CN"};

/**
 * @param {string} lang
 * @returns {string | undefined}
 */
export function localeFor(lang) {
  const candidate = LOCALE_ALIASES[lang] ?? lang;
  try {
    return Intl.DateTimeFormat.supportedLocalesOf(candidate).length ? candidate : undefined;
  } catch {
    return undefined;
  }
}

/** @param {number} value */
const pad = value => String(value).padStart(2, "0");

/**
 * @param {string} lang  Foundry language code.
 * @returns {import('../../types/chat-lens.d.ts').ChatClock}
 */
export function createClock(lang) {
  const locale = localeFor(lang);
  const full = new Intl.DateTimeFormat(locale, {
    year: "numeric", month: "2-digit", day: "2-digit", weekday: "short",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  const section = new Intl.DateTimeFormat(locale, {
    month: "long", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23"
  });
  return {
    clock: ts => {
      const date = new Date(ts);
      return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    },
    full: ts => full.format(new Date(ts)),
    section: ts => section.format(new Date(ts)),
    day: ts => {
      const date = new Date(ts);
      return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
    },
    iso: ts => new Date(ts).toISOString()
  };
}
