'use client';
import { AccessLayout } from '@/components/workspace-frame';

export default function WorkspaceError({ reset }: { reset: () => void }) {
  return <AccessLayout title="Workspace could not load">
    <p className="muted" role="alert">Retry this page or return to the workspace directory.</p>
    <button type="button" className="btn" onClick={reset}>Retry workspace</button>
  </AccessLayout>;
}
