import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Brand } from '@/components/workspace-frame';
import { JourneyProvider, PatientJourney } from '@/components/landing/journey';
import { PortalDirectory } from '@/components/landing/portal-directory';
import { RoleShowcase } from '@/components/landing/role-showcase';
import { SectionIntro } from '@/components/landing/story';
import '../landing.css';

export const metadata: Metadata = {
  title: 'Interactive patient demo',
  description: 'Try a fictional cross-hospital record request, consent decision and revocation in the LankaHealthChain browser demo.',
};

export default function DemoPage() {
  return <div className="lh-home">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <header className="lh-header"><div className="lh-wrap lh-nav-inner"><Brand /><Link className="lh-button lh-secondary" href="/#story"><ArrowLeft aria-hidden="true" /> Back to the story</Link></div></header>
    <main id="main-content" tabIndex={-1}>
      <section className="lh-wrap lh-section lh-demo-page">
        <p className="lh-label">Interactive demo</p>
        <h1>Experience Arun’s journey</h1>
        <p>The demo uses fictional data and runs in your browser. Try both consent decisions, then test what happens when Arun revokes a grant.</p>
        <a className="lh-demo-portals-link" href="#role-workspaces">Portal logins</a>
        <JourneyProvider><PatientJourney integrityHref="/#cardano" /></JourneyProvider>
      </section>
      <section className="lh-band lh-section" id="role-workspaces" aria-label="Role dashboards">
        <div className="lh-wrap">
          <SectionIntro title="Sign in to a portal">Choose your role and sign in with your assigned Keycloak account.</SectionIntro>
          <PortalDirectory />
          <h3 className="lh-preview-heading">Preview the role dashboards</h3>
          <RoleShowcase />
        </div>
      </section>
    </main>
  </div>;
}
