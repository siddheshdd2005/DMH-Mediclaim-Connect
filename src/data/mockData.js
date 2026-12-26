/**
 * WhatsApp–Outlook Bridge — Production Clean Store
 * Clean initial state with empty patient data arrays for live production operation.
 */

export const INITIAL_CONFIG = {
  slaResponseMinutes: 60,
  autoResolveHours: 24,
  businessHoursStart: 9,
  businessHoursEnd: 20,
  workingDays: 'Mon,Tue,Wed,Thu,Fri,Sat',
  timezone: 'Asia/Kolkata',
  staffRegistry: [],
  excludedNumbers: [
    { phone: '919999999999', reason: 'System Health Check Test' }
  ],
  priorityKeywords: [
    { keyword: 'urgent', priority: 'High' },
    { keyword: 'emergency', priority: 'High' },
    { keyword: 'pain', priority: 'High' },
    { keyword: 'bleeding', priority: 'High' },
    { keyword: 'appointment', priority: 'Medium' },
    { keyword: 'report', priority: 'Medium' },
    { keyword: 'billing', priority: 'Medium' }
  ],
  graphSubscription: {}
};
