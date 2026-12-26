import { hospitalDate } from './hospitalDates.js';

export const staffReportColumns = ['Staff ID', 'Staff Name', 'Total Queries Resolved'];

export function summarizeResolutions(resolutions, start, end) {
  const staff = new Map();

  for (const event of resolutions) {
    const day = hospitalDate(event.timestamp);
    if (!day || day < start || day > end) continue;

    const key = event.staffUserId ?? event.staffEmployeeId ?? event.staffName;
    const previous = staff.get(key);
    if (previous && previous.timestamp >= event.timestamp) {
      previous.total++;
    } else {
      staff.set(key, {
        id: event.staffEmployeeId ?? '',
        name: event.staffName,
        total: (previous?.total ?? 0) + 1,
        timestamp: event.timestamp
      });
    }
  }

  return [...staff.values()]
    .map(({ id, name, total }) => [id, name, total])
    .sort((a, b) => b[2] - a[2] || a[1].localeCompare(b[1]) || a[0].localeCompare(b[0]));
}

export function staffReportCsv(rows) {
  const escapeCell = value => {
    const text = String(value);
    const safeText = typeof value === 'string' && /^\s*[=+\-@\t\r]/.test(text) ? "'" + text : text;
    return '"' + safeText.replaceAll('"', '""') + '"';
  };
  return [staffReportColumns, ...rows].map(row => row.map(escapeCell).join(',')).join('\r\n');
}
