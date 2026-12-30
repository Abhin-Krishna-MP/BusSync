import type { Schedule } from '../../workflows/transport-types.js';

const dayMs = 86_400_000;
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const dateMs = (date: string) => Date.parse(date + 'T00:00:00Z');

export function runsOn(schedule: Schedule, date: string) {
  return (
    date >= schedule.effectiveFrom &&
    (!schedule.effectiveThrough || date <= schedule.effectiveThrough) &&
    schedule.weekdays.includes(new Date(dateMs(date)).getUTCDay())
  );
}

export function journeyTimes(date: string, time: string, duration: number) {
  const start = Date.parse(date + 'T' + time + ':00+05:30');
  return {
    startAt: new Date(start).toISOString(),
    endAt: new Date(start + duration * 60_000).toISOString(),
  };
}

export function schedulesOverlap(a: Schedule, b: Schedule) {
  for (const shift of [-1, 0, 1]) {
    const startA = minutes(a.startTime);
    const startB = minutes(b.startTime) + shift * 1440;
    if (startA >= startB + b.durationMinutes || startB >= startA + a.durationMinutes) continue;
    const first = Math.max(dateMs(a.effectiveFrom), dateMs(b.effectiveFrom) - shift * dayMs);
    const last = Math.min(
      a.effectiveThrough ? dateMs(a.effectiveThrough) : Infinity,
      b.effectiveThrough ? dateMs(b.effectiveThrough) - shift * dayMs : Infinity,
    );
    for (let day = first; day <= Math.min(last, first + 6 * dayMs); day += dayMs) {
      const weekday = new Date(day).getUTCDay();
      if (a.weekdays.includes(weekday) && b.weekdays.includes((weekday + shift + 7) % 7))
        return true;
    }
  }
  return false;
}
