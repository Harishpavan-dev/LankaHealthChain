export const hospitalStatuses = ['PENDING', 'APPROVED', 'REJECTED', 'ACTIVE', 'SUSPENDED', 'INACTIVE'] as const;
export type HospitalStatus = typeof hospitalStatuses[number];

export const hospitalTransitions: Record<HospitalStatus, readonly HospitalStatus[]> = {
  PENDING: ['APPROVED', 'REJECTED'],
  APPROVED: ['ACTIVE', 'REJECTED'],
  REJECTED: [],
  ACTIVE: ['SUSPENDED', 'INACTIVE'],
  SUSPENDED: ['ACTIVE', 'INACTIVE'],
  INACTIVE: ['ACTIVE'],
};

export function referralTransition(status: string, actor: 'PATIENT' | 'SOURCE' | 'DESTINATION', decision: string) {
  if (actor === 'PATIENT' && status === 'PATIENT_REVIEW' && ['SHARED', 'DECLINED'].includes(decision)) return decision;
  if (actor === 'DESTINATION' && status === 'SHARED' && decision === 'ACCEPTED') return decision;
  if (actor === 'DESTINATION' && status === 'ACCEPTED' && decision === 'CLOSED') return decision;
  if (actor === 'SOURCE' && ['PATIENT_REVIEW', 'SHARED'].includes(status) && decision === 'CANCELLED') return decision;
  return null;
}
