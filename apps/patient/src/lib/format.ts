/** Pure formatting helpers (unit tested). */

export const rupees = (paise: number | null | undefined): string => {
  if (paise === null || paise === undefined) return '—';
  const r = paise / 100;
  return `₹${r.toLocaleString('en-IN', { maximumFractionDigits: 2, minimumFractionDigits: Number.isInteger(r) ? 0 : 2 })}`;
};

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const weekdayName = (i: number) => DAYS[i] ?? '';

export function formatDate(iso: string | Date | null | undefined, tz = 'Asia/Kolkata'): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = new Intl.DateTimeFormat('en-IN', { timeZone: tz, day: 'numeric', month: 'short', year: 'numeric' }).format(d);
  return p;
}

export function formatTime(iso: string | Date | null | undefined, tz = 'Asia/Kolkata'): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(d).toUpperCase();
}

export function formatDateTime(iso: string | Date | null | undefined, tz = 'Asia/Kolkata'): string {
  if (!iso) return '';
  return `${formatDate(iso, tz)}, ${formatTime(iso, tz)}`;
}

export function relativeTime(iso: string, now = Date.now()): string {
  const diff = now - new Date(iso).getTime();
  const m = Math.floor(diff / 60000);
  if (m < 1) return 'now';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h`;
  const d = Math.floor(h / 24);
  if (d < 7) return `${d}d`;
  const dt = new Date(iso);
  return `${dt.getDate()} ${MONTHS[dt.getMonth()]}`;
}

export const km = (v: number | null | undefined): string => (v === null || v === undefined ? '' : v < 1 ? `${Math.round(v * 1000)} m` : `${v} km`);

export function initials(name: string): string {
  const parts = name.replace(/^dr\.?\s+/i, '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export const doctorTitle = (name: string) => (/^dr\.?\s/i.test(name) ? name : `Dr. ${name}`);

export function ageFrom(dob: string | null | undefined, now = new Date()): number | null {
  if (!dob) return null;
  const d = new Date(dob);
  if (Number.isNaN(d.getTime())) return null;
  let a = now.getFullYear() - d.getFullYear();
  const m = now.getMonth() - d.getMonth();
  if (m < 0 || (m === 0 && now.getDate() < d.getDate())) a--;
  return a;
}

export const fileSize = (b: number) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1048576).toFixed(1)} MB`);
