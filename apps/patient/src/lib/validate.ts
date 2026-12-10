/** Client-side validation. The server validates again; this only gives faster feedback. */

export function normalizePhone(raw: string): string | null {
  const s = raw.replace(/[\s-]/g, '');
  if (/^[6-9]\d{9}$/.test(s)) return s;
  if (/^(\+?91)[6-9]\d{9}$/.test(s)) return s.replace(/^\+?91/, '');
  return null;
}

export const isPin = (s: string) => /^\d{6}$/.test(s.trim());

export function validDob(s: string, now = new Date()): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00`);
  if (Number.isNaN(d.getTime())) return false;
  const [y, m, day] = s.split('-').map(Number);
  if (d.getFullYear() !== y || d.getMonth() + 1 !== m || d.getDate() !== day) return false; // rejects 2024-02-31
  return d <= now && y >= 1900;
}

export const nameOk = (s: string) => s.trim().length >= 2 && s.trim().length <= 100;
