/** Shared SQL fragments. All assume the doctors table is aliased `d`. */

/** Haversine distance in km between two coordinate expressions. */
export const haversine = (lat1: string, lng1: string, lat2: string, lng2: string) =>
  `(12742 * asin(sqrt(LEAST(1, power(sin(radians((${lat1}) - (${lat2}))/2),2)
     + cos(radians(${lat2})) * cos(radians(${lat1})) * power(sin(radians((${lng1}) - (${lng2}))/2),2)))))`;

/**
 * true/false from the doctor's configured weekly schedule, timezone and exceptions.
 * NULL when the doctor has no schedule at all ("availability not confirmed").
 * weekday: 0 = Sunday ... 6 = Saturday (same as Postgres EXTRACT(dow)).
 */
export const OPEN_NOW_SQL = `
CASE WHEN NOT EXISTS (SELECT 1 FROM doctor_schedules z WHERE z.doctor_id = d.user_id) THEN NULL
ELSE (
  d.accepting_bookings
  AND EXISTS (
    SELECT 1 FROM doctor_schedules sc
     WHERE sc.doctor_id = d.user_id
       AND sc.weekday = EXTRACT(dow FROM (now() AT TIME ZONE d.timezone))::int
       AND (now() AT TIME ZONE d.timezone)::time >= sc.start_time
       AND (now() AT TIME ZONE d.timezone)::time <  sc.end_time)
  AND NOT EXISTS (
    SELECT 1 FROM schedule_exceptions e
     WHERE e.doctor_id = d.user_id AND now() BETWEEN e.starts_at AND e.ends_at)
) END`;

/**
 * Does one of the doctor's configured service areas cover the patient's location?
 * Matches on PIN code or on a radius around the service-area centre.
 * Pass the already-bound parameter placeholders (with casts) for lat, lng and pin.
 */
export const coversLocationSql = (lat: string, lng: string, pin: string) => `
EXISTS (
  SELECT 1 FROM doctor_service_areas a
   WHERE a.doctor_id = d.user_id
     AND ( (${pin}::text IS NOT NULL AND a.pin_code = ${pin}::text)
        OR (${lat}::float8 IS NOT NULL AND ${lng}::float8 IS NOT NULL
            AND a.center_lat IS NOT NULL AND a.radius_km IS NOT NULL
            AND ${haversine('a.center_lat', 'a.center_lng', `${lat}::float8`, `${lng}::float8`)} <= a.radius_km) ))`;

/** Latest fee row effective now. */
export const LATEST_FEE_JOIN = `
LEFT JOIN LATERAL (
  SELECT * FROM fee_schedules f
   WHERE f.doctor_id = d.user_id AND f.effective_from <= now()
   ORDER BY f.effective_from DESC LIMIT 1) fs ON true`;

export const escapeLike = (s: string) => s.replace(/[\\%_]/g, (m) => `\\${m}`);
