const hospitalDay = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit'
});

export function hospitalDate(value) {
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
    const local = value.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
    if (local) return [local[3], local[2], local[1]].join('-');
  }
  const date = new Date(value ?? NaN);
  if (!Number.isFinite(date.getTime())) return '';
  const parts = Object.fromEntries(hospitalDay.formatToParts(date).map(({ type, value }) => [type, value]));
  return [parts.year, parts.month, parts.day].join('-');
}

export function matchesHospitalRange(item, range, date, now = Date.now()) {
  if (range === 'all') return true;
  if (range === '7days') {
    const sent = Date.parse(item.timestamp);
    return Number.isFinite(sent) && sent >= now - 7 * 24 * 3600 * 1000 && sent <= now;
  }
  const key = hospitalDate(item.timestamp) || hospitalDate(item.date);
  return Boolean(key) && key === (range === 'today' ? hospitalDate(now) : date);
}

export function conversationPhone(phone) {
  return String(phone || '').replace(/\D/g, '').slice(-10);
}

export function latestMessageTimes(messages) {
  const times = new Map();
  for (const message of messages) {
    const phone = conversationPhone(message.phone);
    const timestamp = Date.parse(message.timestamp);
    if (phone && Number.isFinite(timestamp) && timestamp > (times.get(phone) ?? -Infinity)) {
      times.set(phone, timestamp);
    }
  }
  return times;
}
