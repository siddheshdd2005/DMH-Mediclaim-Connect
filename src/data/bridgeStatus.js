export function subscriptionDisplay(subscription) {
  const id = subscription?.subscriptionId || subscription?.id;
  if (!id || id === 'not-configured') return { label: 'Not configured' };

  const expiresAt = Date.parse(subscription.expirationDateTime);
  if (!Number.isFinite(expiresAt)) return { label: 'Status unavailable' };

  const date = new Date(expiresAt).toLocaleString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit'
  });
  const timeRemaining = expiresAt - Date.now();
  if (timeRemaining <= 0) return { date, label: 'Expired' };
  if (subscription.active === true || subscription.status === 'ACTIVE') {
    return { date, active: true, label: timeRemaining < 12 * 60 * 60 * 1000 ? 'Expiring soon' : 'Active' };
  }
  return { date, label: 'Needs attention' };
}
