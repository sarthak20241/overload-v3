import { locale, tr } from '../i18n.ts';
export function bodyHeadline(counts: Record<string, number>): string {
  const entries = Object.entries(counts).filter(([, v]) => v > 0);
  if (entries.length === 0) return tr('Where the sets went.');

  const total = entries.reduce((s, [, v]) => s + v, 0);
  entries.sort((a, b) => b[1] - a[1]);
  const [topGroup, topSets] = entries[0];

  if (topSets / total > 0.4) return tr('{topGroup} did the work.', { topGroup });
  if (entries.length >= 3 && topSets / total < 0.3) return tr('Nothing skipped.');
  return tr('Where the sets went.');
}

export function formatDate(date: Date | string): string {
  const d = typeof date === 'string' ? new Date(date) : date;
  return d.toLocaleDateString(locale('en-US'), { day: 'numeric', month: 'short' });
}
