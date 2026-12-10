import { describe, expect, it } from 'vitest';
import { generateSlots, tzOffsetMinutes } from '../src/lib/slots';

const allWeek = (start: string, end: string, slot = 30) => [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, start_time: start, end_time: end, slot_minutes: slot }));
// Thu 10 Dec 2026, 12:00 IST = 06:30 UTC
const NOW = new Date('2026-12-10T06:30:00Z');

describe('tzOffsetMinutes', () => {
  it('knows IST and New York (with DST)', () => {
    expect(tzOffsetMinutes(NOW, 'Asia/Kolkata')).toBe(330);
    expect(tzOffsetMinutes(NOW, 'America/New_York')).toBe(-300);
    expect(tzOffsetMinutes(new Date('2026-07-10T12:00:00Z'), 'America/New_York')).toBe(-240);
  });
});

describe('generateSlots', () => {
  it('builds 30-minute slots in the doctor timezone and skips the past and the 30 minute lead time', () => {
    const d = generateSlots({ schedule: allWeek('10:00', '14:00'), tz: 'Asia/Kolkata', now: NOW, days: 2 });
    expect(d[0].key).toBe('2026-12-10');
    // now is 12:00 IST; lead 30 min -> first slot 12:30
    expect(d[0].slots.map((s) => s.label)).toEqual(['12:30 PM', '1:00 PM', '1:30 PM']);
    expect(d[0].slots[0].iso).toBe('2026-12-10T07:00:00.000Z');
    expect(d[1].slots).toHaveLength(8);
    expect(d[1].slots[0].label).toBe('10:00 AM');
  });

  it('removes slots that are booked or blocked', () => {
    const d = generateSlots({
      schedule: allWeek('10:00', '12:00'), tz: 'Asia/Kolkata', now: NOW, days: 2,
      busy: ['2026-12-11T04:30:00.000Z'], // 10:00 IST
      blocked: [{ starts_at: '2026-12-11T05:00:00Z', ends_at: '2026-12-11T06:00:00Z' }], // 10:30-11:30 IST
    });
    expect(d[0].slots.map((s) => s.label)).toEqual(['11:30 AM']);
  });

  it('only offers days the doctor works, and handles several ranges per day', () => {
    const sched = [{ weekday: 5, start_time: '09:00', end_time: '10:00' }, { weekday: 5, start_time: '16:00', end_time: '17:00' }]; // Fridays
    const d = generateSlots({ schedule: sched, tz: 'Asia/Kolkata', now: NOW, days: 14 });
    expect(d.map((x) => x.key)).toEqual(['2026-12-11', '2026-12-18']); // 14 days from Thu 10 Dec ends on 23 Dec
    expect(d[0].slots.map((s) => s.label)).toEqual(['9:00 AM', '9:30 AM', '4:00 PM', '4:30 PM']);
  });

  it('returns nothing when there is no schedule', () => {
    expect(generateSlots({ schedule: [], tz: 'Asia/Kolkata', now: NOW })).toEqual([]);
  });

  it('uses the doctor timezone for the calendar day, not the device day', () => {
    // 23:30 IST on the 10th is still the 10th in India but the 10th 18:00 UTC; the slot day must follow the doctor
    const late = new Date('2026-12-10T18:00:00Z'); // 23:30 IST
    const d = generateSlots({ schedule: allWeek('00:00', '01:00'), tz: 'Asia/Kolkata', now: late, days: 2 });
    expect(d[0].key).toBe('2026-12-11');
    expect(d[0].slots[0].iso).toBe('2026-12-10T18:30:00.000Z'); // 00:00 IST on the 11th
  });

  it('converts correctly for a DST zone', () => {
    const d = generateSlots({ schedule: allWeek('09:00', '10:00'), tz: 'America/New_York', now: NOW, days: 2 });
    // It is 01:30 in New York now, so 09:00 EST today (= 14:00 UTC) is the first slot.
    expect(d[0].slots[0].iso).toBe('2026-12-10T14:00:00.000Z');
  });
});
