export const workspaces = [
  { name: 'Patient', href: '/patient', role: 'patient', icon: 'patient', description: 'View your health history, respond to access requests and review who accessed your records.' },
  { name: 'Doctor', href: '/doctor', role: 'doctor', icon: 'doctor', description: 'Document consultations, coordinate referrals and request patient consent to view records.' },
  { name: 'Network Admin', href: '/admin', role: 'network_admin', icon: 'network', description: 'Set network policy, manage hospital enrollment and monitor service readiness.' },
  { name: 'Hospital Admin', href: '/hospital-admin', role: 'hospital_admin', icon: 'hospital', description: 'Manage your hospital’s departments, staff invitations and clinician verification.' },
  { name: 'Security Auditor', href: '/auditor', role: 'security_auditor', icon: 'audit', description: 'Review de-identified access events, filter audit logs and track investigations.' },
  { name: 'Researcher', href: '/researcher', role: 'researcher', icon: 'research', description: 'Submit research requests and explore approved aggregate statistics from synthetic records.' },
] as const;

export type WorkspaceName = typeof workspaces[number]['name'];
