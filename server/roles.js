import { liveMessagingEnabled } from './runtimeMode.js';

const staffPermissions = ['cockpit', 'crm', 'vault', 'reply', 'resolve', 'notes', 'analytics'];
const mediclaimPermissions = [...staffPermissions, 'manage_cases'];

export const roles = {
  admin: {
    label: 'Super Administrator',
    permissions: [...mediclaimPermissions, 'automation', 'config', 'manage_staff',
      ...(!liveMessagingEnabled ? ['simulator'] : [])]
  },
  mediclaim_admin: {
    label: 'Mediclaim Administrator',
    permissions: [...mediclaimPermissions, 'manage_staff']
  },
  staff: {
    label: 'Staff',
    permissions: staffPermissions
  }
};

export function getDashboardUser(user) {
  if (!user || user.disabled_at) return null;
  const role = ['doctor', 'nurse', 'director'].includes(user.role) ? 'staff' : user.role;
  if (!Object.hasOwn(roles, role)) return null;

  const accountRole = roles[role];
  const permissions = user.role === 'director'
    ? accountRole.permissions.filter(permission => permission === 'cockpit' || permission === 'vault')
    : accountRole.permissions;

  return {
    id: user.id,
    email: user.email,
    name: user.name,
    employeeId: user.employee_id || null,
    role,
    roleLabel: accountRole.label,
    initials: user.initials,
    department: user.department || 'General Medicine',
    permissions
  };
}

export function normalizeEmployeeId(value) {
  const id = typeof value === 'string' ? value.normalize('NFKC').trim().toUpperCase() : '';
  return /^[A-Z0-9][A-Z0-9._/-]{0,63}$/.test(id) ? id : '';
}

export const previewAccounts = [
  { role: 'admin', email: 'admin@dmhospital.org', employeeId: 'PREVIEW-ADMIN', password: 'Admin@DMH2026!', name: 'Dr. Admin (Master)', initials: 'DM' },
  { role: 'mediclaim_admin', email: 'mediclaim@dmhospital.org', employeeId: 'PREVIEW-MEDICLAIM_ADMIN', password: 'Mediclaim@DMH2026!', name: 'Mediclaim Administrator', initials: 'MA' },
  { role: 'staff', email: 'staff@dmhospital.org', employeeId: 'PREVIEW-STAFF', password: 'Staff@DMH2026!', name: 'Dr. Staff (Clinical)', initials: 'DS' }
];

