import Link from 'next/link';
import type { ReactNode } from 'react';
import { Icon, type IconName } from './icon';

export function Brand() {
  return <Link className="brand" href="/">
    <span className="mark" aria-hidden="true" />
    LankaHealthChain
  </Link>;
}

export function SiteHeader({ children }: { children?: ReactNode }) {
  return <header className="site-header">
    <div className="site-header-inner">
      <Brand />
      {children ?? <span className="environment-label"><Icon name="lock" /> Synthetic data only</span>}
    </div>
  </header>;
}

type AccessLayoutProps = {
  title: string;
  contextTitle?: string;
  description?: string;
  icon?: IconName;
  children?: ReactNode;
};

export function AccessLayout({
  title,
  contextTitle = 'Workspace access',
  description = 'Each workspace opens with the account assigned to that role.',
  icon = 'lock',
  children,
}: AccessLayoutProps) {
  return <>
    <SiteHeader />
    <main className="access-layout">
      <aside className="access-context" aria-label={contextTitle}>
        <span className="icon-tile access-icon"><Icon name={icon} /></span>
        <p className="access-context-title">{contextTitle}</p>
        <p>{description}</p>
      </aside>
      <section className="auth" aria-labelledby="workspace-title">
        <h1 id="workspace-title">{title}</h1>
        {children}
        <Link className="auth-back" href="/#role-workspaces"><Icon name="grid" /> All workspaces</Link>
      </section>
    </main>
  </>;
}

export function WorkspaceLoading() {
  return <AccessLayout title="Opening your workspace…" />;
}
