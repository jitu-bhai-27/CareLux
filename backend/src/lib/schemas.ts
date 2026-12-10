import { z } from 'zod';

export const uuid = z.string().uuid();

export const addressSchema = z.object({
  label: z.string().max(40).optional(),
  line1: z.string().min(3).max(200),
  line2: z.string().max(200).optional(),
  landmark: z.string().max(200).optional(),
  city: z.string().min(2).max(80),
  state: z.string().max(80).optional(),
  pin_code: z.string().regex(/^\d{6}$/, 'PIN code must be 6 digits'),
  lat: z.number().min(-90).max(90).optional(),
  lng: z.number().min(-180).max(180).optional(),
});
export type Address = z.infer<typeof addressSchema>;

export const pageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(20),
  offset: z.coerce.number().int().min(0).max(10000).default(0),
});

export const isoDate = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((s) => {
    const d = new Date(s);
    return !Number.isNaN(d.getTime()) && d <= new Date() && d.getFullYear() >= 1900;
  }, 'Enter a valid past date');
