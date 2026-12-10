import { Router } from 'express';
import { z } from 'zod';
import { q } from '../db/pool';
import { wrap } from '../http';

export const catalogRouter = Router();

catalogRouter.get(
  '/specialties',
  wrap(async (_req, res) => {
    res.json({
      items: await q(
        `SELECT id, parent_id, name, home_visit_eligible FROM specialties WHERE active ORDER BY parent_id NULLS FIRST, name`,
      ),
    });
  }),
);

/**
 * "Describe your problem" routing. This is a keyword router, NOT a diagnostic engine.
 * Emergency terms are checked first and always win. The keyword lists are a starting point
 * and must be reviewed by qualified medical professionals before launch.
 */
catalogRouter.post(
  '/triage/route',
  wrap(async (req, res) => {
    const { text } = z.object({ text: z.string().trim().min(2).max(1000) }).parse(req.body);
    const t = ` ${text.toLowerCase().replace(/[^a-z0-9ऀ-ॿ' ]+/g, ' ')} `;

    const cats = await q<{
      id: number; name: string; specialty_id: number | null; is_emergency: boolean;
      keywords: string[]; emergency_message: string | null; specialty_name: string | null;
    }>(
      `SELECT c.id, c.name, c.specialty_id, c.is_emergency, c.keywords, c.emergency_message, s.name AS specialty_name
         FROM problem_categories c LEFT JOIN specialties s ON s.id = c.specialty_id`,
    );
    const hits = cats
      .map((c) => ({ c, n: c.keywords.filter((k) => t.includes(k.toLowerCase())).length }))
      .filter((x) => x.n > 0);

    const emergency = hits.find((h) => h.c.is_emergency);
    if (emergency) {
      return res.json({
        emergency: true,
        emergency_message:
          emergency.c.emergency_message ??
          'These symptoms can be life-threatening. Call 112 or 108 (ambulance) now or go to the nearest hospital emergency department. Do not wait for a home visit.',
        suggestions: [],
        disclaimer: 'CareLux chat and home visits are not emergency services.',
      });
    }

    const bySpec = new Map<number, { specialty_id: number; specialty_name: string; matched: string[]; score: number }>();
    for (const { c, n } of hits) {
      if (!c.specialty_id || !c.specialty_name) continue;
      const cur = bySpec.get(c.specialty_id) ?? { specialty_id: c.specialty_id, specialty_name: c.specialty_name, matched: [], score: 0 };
      cur.matched.push(c.name);
      cur.score += n;
      bySpec.set(c.specialty_id, cur);
    }
    let suggestions = [...bySpec.values()].sort((a, b) => b.score - a.score).slice(0, 3);
    if (!suggestions.length) {
      const gp = await q<{ id: number; name: string }>(`SELECT id, name FROM specialties WHERE name = 'General Physician' LIMIT 1`);
      suggestions = gp.map((g) => ({ specialty_id: g.id, specialty_name: g.name, matched: [], score: 0 }));
    }
    res.json({
      emergency: false,
      suggestions: suggestions.map(({ score: _s, ...rest }) => rest),
      disclaimer:
        'This is a suggestion to help you find the right doctor, not a diagnosis. If symptoms are severe or getting worse, seek emergency care.',
    });
  }),
);
