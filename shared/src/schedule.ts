import { toMinutes, formatDate, formatTime } from './format';

export type StripKind = 'int-day' | 'ext-day' | 'int-night' | 'ext-night';

export function stripKind(intExt: string, timeOfDay: string): StripKind {
  const night = /NIGHT|EVENING|DUSK/.test(timeOfDay.toUpperCase());
  const ext = intExt === 'EXT' || intExt === 'EST';
  return `${ext ? 'ext' : 'int'}-${night ? 'night' : 'day'}`;
}

/** Stripboard colours: INT day white, EXT day yellow, INT night blue, EXT night green. */
export const STRIP_COLORS: Record<StripKind, { bg: string; label: string }> = {
  'int-day': { bg: '#ffffff', label: 'INT · Day' },
  'ext-day': { bg: '#fde68a', label: 'EXT · Day' },
  'int-night': { bg: '#bfdbfe', label: 'INT · Night' },
  'ext-night': { bg: '#bbf7d0', label: 'EXT · Night' },
};

export interface WarningDay {
  id: string;
  dayNumber: number;
  date: string | null;
  location: { id: string; name: string; availability: { from: string; to: string }[] } | null;
  scenes: {
    id: string;
    sceneNumber: number;
    startTime: string | null;
    endTime: string | null;
    /** Stable identity of each performer plus the label shown in warnings. */
    cast: { key: string; label: string }[];
  }[];
}

export interface ScheduleWarning {
  dayId: string;
  type: 'actor' | 'location';
  message: string;
}

export function scheduleWarnings(days: WarningDay[]): ScheduleWarning[] {
  const warnings: ScheduleWarning[] = [];

  for (const day of days) {
    const ranges = day.location?.availability ?? [];
    if (day.date && ranges.length && !ranges.some((r) => day.date! >= r.from && day.date! <= (r.to || r.from))) {
      warnings.push({
        dayId: day.id,
        type: 'location',
        message: `Day ${day.dayNumber}: ${day.location!.name} is not available on ${formatDate(day.date)}.`,
      });
    }
  }

  const slots = days.flatMap((day) =>
    day.scenes
      .filter((s) => day.date && s.startTime && s.endTime)
      .flatMap((s) => s.cast.map((c) => ({ day, scene: s, ...c, from: toMinutes(s.startTime!), to: toMinutes(s.endTime!) }))),
  );
  const seen = new Set<string>();
  for (let i = 0; i < slots.length; i++) {
    for (let j = i + 1; j < slots.length; j++) {
      const a = slots[i];
      const b = slots[j];
      if (a.key !== b.key || a.scene.id === b.scene.id || a.day.date !== b.day.date) continue;
      if (a.from >= b.to || b.from >= a.to) continue;
      const id = [a.key, a.scene.id, b.scene.id].join('|');
      if (seen.has(id)) continue;
      seen.add(id);
      warnings.push({
        dayId: a.day.id,
        type: 'actor',
        message: `${a.label} is double-booked on ${formatDate(a.day.date)}: scene ${a.scene.sceneNumber} (Day ${a.day.dayNumber}, ${formatTime(a.scene.startTime)}) and scene ${b.scene.sceneNumber} (Day ${b.day.dayNumber}, ${formatTime(b.scene.startTime)}).`,
      });
    }
  }
  return warnings;
}
