const LIMIT_RE = /hit your [^·\n]*limit|usage limit reached/i;
const RESET_RE = /resets\s+(?:([A-Za-z]{3})[a-z]*\.?\s+(\d{1,2}),?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\s*(?:\(([^)]+)\))?/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const FALLBACK_MS = 60 * 60_000;
const MARGIN_MS = 60_000;
const DAY_MS = 24 * 60 * 60_000;

function wallClock(date, timeZone) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })
      .formatToParts(date)
      .map((p) => [p.type, Number(p.value)]),
  );
  return { year: parts.year, month: parts.month - 1, day: parts.day, hour: parts.hour % 24, minute: parts.minute };
}

function resetDelayMs(match, now) {
  const [, monthName, dayText, hourText, minuteText, meridiem, timeZone] = match;
  let clock;
  try {
    clock = wallClock(now, timeZone || undefined);
  } catch {
    clock = wallClock(now, undefined);
  }
  const hour = (Number(hourText) % 12) + (meridiem.toLowerCase() === "pm" ? 12 : 0);
  const minute = Number(minuteText ?? 0);
  const month = monthName ? MONTHS.indexOf(monthName.toLowerCase()) : clock.month;
  if (month < 0) {
    return null;
  }
  const day = dayText ? Number(dayText) : clock.day;
  const from = Date.UTC(clock.year, clock.month, clock.day, clock.hour, clock.minute);
  let delay = Date.UTC(clock.year, month, day, hour, minute) - from;
  if (delay <= 0) {
    delay = monthName ? Date.UTC(clock.year + 1, month, day, hour, minute) - from : delay + DAY_MS;
  }
  return delay - now.getUTCSeconds() * 1000 - now.getUTCMilliseconds();
}

// O CLI avisa só com texto ("resets 6:40pm (America/Sao_Paulo)"), em hora local
// do fuso citado. Sem horário legível, pausa uma hora e tenta de novo.
export function usageLimitReset(text, now = new Date()) {
  const message = String(text ?? "");
  if (!LIMIT_RE.test(message)) {
    return null;
  }
  const match = RESET_RE.exec(message);
  const delay = match ? resetDelayMs(match, now) : null;
  return new Date(now.getTime() + (delay ?? FALLBACK_MS) + MARGIN_MS).toISOString();
}
