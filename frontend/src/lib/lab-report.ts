export type LabReportDraft = { title: string; conclusion: string };

export function readLabReport(resource: Record<string, unknown>) {
  if (resource.resourceType !== 'DiagnosticReport') return null;
  const code = resource.code;
  const title = code && typeof code === 'object' && 'text' in code && typeof code.text === 'string' ? code.text.trim() : '';
  const conclusion = typeof resource.conclusion === 'string' ? resource.conclusion.trim() : '';
  const status = typeof resource.status === 'string' ? resource.status.trim() : '';
  return title || conclusion ? { title, conclusion, status } : null;
}

export function labReportResource({ title, conclusion }: LabReportDraft,
  base: Record<string, unknown> = { resourceType: 'DiagnosticReport', status: 'final' }) {
  const { code, conclusion: _previous, ...fields } = base;
  const originalCode = code && typeof code === 'object' ? code : {};
  const result = conclusion.trim();
  return { ...fields, code: { ...originalCode, text: title.trim() }, ...(result ? { conclusion: result } : {}) };
}
