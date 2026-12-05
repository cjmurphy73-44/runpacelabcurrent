// Read every existing session for a bounded set of dates before deciding that
// Garmin/COROS imports are new. A fixed 500-row list can silently truncate an
// active athlete's history and create duplicates.
const PAGE_SIZE = 250;
const MAX_EXISTING = 3000;

export async function readExistingWorkoutDates(
  entity: { filter: (...args: any[]) => Promise<unknown> },
  athleteId: string,
  dates: string[],
): Promise<Map<string, any[]>> {
  if (!entity?.filter || !athleteId || !Array.isArray(dates) ||
      dates.length > 2000 || dates.some(d => typeof d !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}$/.test(d))) {
    throw new Error('existing_workout_scope_invalid');
  }
  const result = new Map<string, any[]>();
  const uniqueDates = [...new Set(dates)];
  let total = 0;
  // Small date groups keep queries selective; pagination is always by a
  // stable sort rather than the order returned by the database.
  for (let i = 0; i < uniqueDates.length; i += 50) {
    const group = uniqueDates.slice(i, i + 50);
    const allowed = new Set(group);
    for (let offset = 0; offset < MAX_EXISTING; offset += PAGE_SIZE) {
      const page = await entity.filter(
        { athlete_id: athleteId, date: { $in: group } },
        'id', PAGE_SIZE, offset,
      );
      if (!Array.isArray(page) || page.length > PAGE_SIZE ||
          page.some(r => !r || r.athlete_id !== athleteId || !allowed.has(r.date) ||
            typeof r.id !== 'string' || !r.id)) {
        throw new Error('existing_workout_page_unverified');
      }
      total += page.length;
      if (total > MAX_EXISTING) throw new Error('existing_workout_limit');
      for (const row of page) {
        const rows = result.get(row.date) || [];
        rows.push(row);
        result.set(row.date, rows);
      }
      if (page.length < PAGE_SIZE) break;
      if (offset + PAGE_SIZE >= MAX_EXISTING) throw new Error('existing_workout_limit');
    }
  }
  return result;
}
