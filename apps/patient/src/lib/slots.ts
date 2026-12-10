/**
 * Slot generation, pure and unit tested. The server re-validates every slot (hours, grid, exceptions, double booking);
 * this only decides what to offer.
 */

export interface ScheduleRow { weekday: number; start_time: string; end_time: string; slot_minutes?: number }
export interface Blocked { starts_at: string; ends_at: string }
export interface Slot { iso: string; label: string }
export interface DaySlots { key: string; weekday: number; day: number; month: number; slots: Slot[] }

/** Offset (minutes east of UTC) of `tz` at the instant `date`. */
export function tzOffsetMinutes(date: Date, tz: string): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(date);
  const g = (t: string) => Number(parts.find((p) => p.type === t)!.value);
  const asUtc = Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second'));
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60000);
}

const toMin = (t: string) => { const [h, m] = t.split(':').map(Number); return h * 60 + m; };
const fmt = (min: number) => {
  const h = Math.floor(min / 60) % 24, m = min % 60;
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};

export function generateSlots(opts: {
  schedule: ScheduleRow[]; tz: string; now?: Date; days?: number; busy?: string[]; blocked?: Blocked[]; minLeadMinutes?: number; defaultSlot?: number;
}): DaySlots[] {
  const { schedule, tz, days = 14, busy = [], blocked = [], minLeadMinutes = 30, defaultSlot = 30 } = opts;
  const now = opts.now ?? new Date();
  const busySet = new Set(busy.map((b) => new Date(b).getTime()));
  const out: DaySlots[] = [];
  const earliest = now.getTime() + minLeadMinutes * 60000;
  const latest = now.getTime() + 90 * 24 * 3600 * 1000;

  // Walk calendar days in the doctor's own timezone.
  const off0 = tzOffsetMinutes(now, tz);
  const local0 = new Date(now.getTime() + off0 * 60000);
  const startMidnightUtcLocal = Date.UTC(local0.getUTCFullYear(), local0.getUTCMonth(), local0.getUTCDate());

  for (let i = 0; i < days; i++) {
    const dayLocal = new Date(startMidnightUtcLocal + i * 86400000); // midnight of that local day, expressed as "UTC fields"
    const weekday = dayLocal.getUTCDay();
    const rows = schedule.filter((s) => s.weekday === weekday);
    const slots: Slot[] = [];
    for (const r of rows) {
      const step = r.slot_minutes ?? defaultSlot;
      const start = toMin(r.start_time), end = toMin(r.end_time);
      for (let m = start; m + step <= end; m += step) {
        // Resolve local wall-clock -> instant using the offset valid at that moment (handles DST zones too).
        const guess = dayLocal.getTime() + m * 60000;
        let instant = guess - off0 * 60000;
        instant = guess - tzOffsetMinutes(new Date(instant), tz) * 60000;
        if (instant < earliest || instant > latest) continue;
        if (busySet.has(instant)) continue;
        if (blocked.some((b) => instant >= new Date(b.starts_at).getTime() && instant < new Date(b.ends_at).getTime())) continue;
        slots.push({ iso: new Date(instant).toISOString(), label: fmt(m) });
      }
    }
    if (slots.length) out.push({ key: dayLocal.toISOString().slice(0, 10), weekday, day: dayLocal.getUTCDate(), month: dayLocal.getUTCMonth(), slots });
  }
  return out;
}
