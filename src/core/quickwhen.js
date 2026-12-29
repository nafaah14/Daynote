/** The add bar's day and time ({ day: 'YYYY-MM-DD' | '', time: 'HH:MM' | '' }). Pure. */
export const ymd = (d) => d.toLocaleDateString('en-CA');
const hm = (d) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
export const NO_WHEN = { day: '', time: '' };

export const passed = (day, time, now = new Date()) => !!day && !!time && new Date(`${day}T${time}`) <= now;

/** A day, or the same one again to take it off (and its time with it). */
export function pickDay(when, day, now = new Date()) {
  if (!day || when.day === day) return NO_WHEN;
  return { day, time: passed(day, when.time, now) ? '' : when.time };
}

/** A time with no day yet means the next time the clock shows it: today, or tomorrow. */
export function pickTime(when, time, now = new Date()) {
  if (!time || when.time === time) return { ...when, time: '' };
  if (when.day) return { ...when, time };
  const d = new Date(now);
  if (passed(ymd(d), time, now)) d.setDate(d.getDate() + 1);
  return { day: ymd(d), time };
}

export function inMinutes(min, now = new Date()) {
  const d = new Date(now.getTime() + min * 60_000);
  return { day: ymd(d), time: hm(d) };
}

export const whenIso = ({ day, time }) => (day ? new Date(`${day}T${time || '00:00'}`).toISOString() : null);

/** A task's reminder always has a time: 8am, or the next usual one still ahead today. */
export function withTime(when, now = new Date()) {
  if (!when.day || when.time) return when;
  const time = ['08:00', '12:00', '15:00', '20:00'].find((t) => !passed(when.day, t, now));
  return time ? { ...when, time } : inMinutes(60, now);
}
