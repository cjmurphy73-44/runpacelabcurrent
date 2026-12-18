// The athlete's own calendar date. COROS reports an overnight recovery record against the
// day it was measured, so "today" must be the athlete's local date, never the UTC date.
export function localCalendarDate(date = new Date()) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}