import { describe, expect, it } from 'vitest';
import { ageFrom, doctorTitle, formatDate, formatTime, initials, km, relativeTime, rupees } from '../src/lib/format';
import { isPin, normalizePhone, validDob } from '../src/lib/validate';

describe('format', () => {
  it('formats rupees from paise', () => {
    expect(rupees(80000)).toBe('₹800');
    expect(rupees(12550)).toBe('₹125.50');
    expect(rupees(12345600)).toBe('₹1,23,456');
    expect(rupees(null)).toBe('—');
  });
  it('formats times in the doctor timezone, not the device timezone', () => {
    const iso = '2026-12-10T05:30:00.000Z';
    expect(formatTime(iso, 'Asia/Kolkata')).toBe('11:00 AM');
    expect(formatTime(iso, 'America/New_York')).toBe('12:30 AM');
    expect(formatDate(iso, 'Asia/Kolkata')).toBe('10 Dec 2026');
    expect(formatDate(null)).toBe('');
    expect(formatTime('garbage')).toBe('');
  });
  it('shows short distances in metres', () => {
    expect(km(0.4)).toBe('400 m');
    expect(km(3.2)).toBe('3.2 km');
    expect(km(null)).toBe('');
  });
  it('builds initials and titles', () => {
    expect(initials('Dr. Anita Sharma')).toBe('AS');
    expect(initials('Meera')).toBe('M');
    expect(doctorTitle('Anita Sharma')).toBe('Dr. Anita Sharma');
    expect(doctorTitle('Dr Anita Sharma')).toBe('Dr Anita Sharma');
  });
  it('relative time', () => {
    const now = new Date('2026-12-10T12:00:00Z').getTime();
    expect(relativeTime('2026-12-10T11:59:40Z', now)).toBe('now');
    expect(relativeTime('2026-12-10T11:30:00Z', now)).toBe('30m');
    expect(relativeTime('2026-12-10T08:00:00Z', now)).toBe('4h');
    expect(relativeTime('2026-12-08T12:00:00Z', now)).toBe('2d');
  });
  it('age', () => {
    expect(ageFrom('2000-12-11', new Date('2026-12-10'))).toBe(25);
    expect(ageFrom('2000-12-10', new Date('2026-12-10'))).toBe(26);
    expect(ageFrom(null)).toBeNull();
  });
});

describe('validate', () => {
  it('accepts Indian mobile formats and rejects others', () => {
    expect(normalizePhone('98765 43210')).toBe('9876543210');
    expect(normalizePhone('+91 98765-43210')).toBe('9876543210');
    expect(normalizePhone('919876543210')).toBe('9876543210');
    expect(normalizePhone('1234567890')).toBeNull();
    expect(normalizePhone('98765')).toBeNull();
  });
  it('validates PIN and DOB', () => {
    expect(isPin('110001')).toBe(true);
    expect(isPin('11001')).toBe(false);
    expect(validDob('1990-04-02')).toBe(true);
    expect(validDob('2024-02-31')).toBe(false);
    expect(validDob('2999-01-01')).toBe(false);
    expect(validDob('02-04-1990')).toBe(false);
  });
});
