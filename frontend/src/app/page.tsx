import type { Metadata } from 'next';
import dynamic from 'next/dynamic';
import Image from 'next/image';
import Link from 'next/link';
import { ArrowRight, Check, ChevronDown, Code2, FileText, FlaskConical, GitBranch, Layers, LockKeyhole, ShieldCheck } from 'lucide-react';
import consultation from '@/assets/clinic-consultation.webp';
import { Brand } from '@/components/workspace-frame';
import { LandingWorkflows } from '@/components/landing-workflows';
import { ArchitectureExplorer, HowExplorer, MidnightExplorer, SecurityExplorer } from '@/components/landing/interactive-exhibits';
import { JourneyProvider, PatientJourney } from '@/components/landing/journey';
import { LandingNavbar } from '@/components/landing/navigation';
import { PortalDirectory } from '@/components/landing/portal-directory';
import { RoleShowcase } from '@/components/landing/role-showcase';
import { CinematicHero, FutureVision, SectionIntro, StoryChapters } from '@/components/landing/story';
import { navigation, questions } from '@/lib/landing-content';
import './landing.css';

const MerkleExplorer = dynamic(() => import('@/components/landing/merkle-explorer'), { loading: () => <p>Loading the local proof demo…</p> });

const description = 'Sign in to a LankaHealthChain workspace or follow a fictional patient through consent-based record exchange. Explore HL7 FHIR, Cardano integrity commitments and Midnight consent.';
export const metadata: Metadata = {
  title: { absolute: 'LankaHealthChain | Privacy-Preserving Healthcare Interoperability' },
  description,
  openGraph: { title: 'LankaHealthChain | Your health. Your records. Your control.', description, type: 'website', siteName: 'LankaHealthChain' },
  twitter: { card: 'summary_large_image', title: 'LankaHealthChain | Your health. Your records. Your control.', description, images: [{ url: '/opengraph-image.jpg', alt: 'LankaHealthChain. Arun sits in his home office.' }] },
};

const projectStatus = [
  { icon: ShieldCheck, title: 'Verified on a synthetic stack', detail: 'Six role workspaces, Keycloak sign-in, hospital enrollment, clinical revisions, referrals, local consent and audit logging.' },
  { icon: GitBranch, title: 'Cardano Preprod anchor confirmed', detail: 'A synthetic batch was signed with Lace, confirmed on Preprod, and its exact record revision verified through the API. New batches still need authorized submission.' },
  { icon: FlaskConical, title: 'Midnight verified on local Ledger 9', detail: 'Synthetic grant and revocation completed in an isolated Ledger 9 flow. Public testnet deployment and production patient-witness integration remain.' },
];

const exchangePrinciples = [
  { icon: LockKeyhole, title: 'Patient-controlled access', detail: 'Approve specific record types for a limited time.' },
  { icon: FileText, title: 'HL7 FHIR R4 records', detail: 'Share clinical information in a standard format.' },
  { icon: Layers, title: 'Verifiable record integrity', detail: 'Check a revision against a confirmed batch proof.' },
];

export default function Home() {
  return <div className="lh-home">
    <a className="skip-link" href="#main-content">Skip to content</a>
    <LandingNavbar />
    <main id="main-content" tabIndex={-1}>
      <section className="lh-intro" aria-labelledby="lh-intro-title">
        <div className="lh-wrap lh-intro-content">
          <div className="lh-intro-copy">
            <span className="lh-intro-badge"><LockKeyhole aria-hidden="true" /> Synthetic data demo</span>
            <h1 id="lh-intro-title">Your health records, shared with your consent.</h1>
            <p>LankaHealthChain demonstrates how patients and verified care teams in Sri Lanka can exchange health records across hospitals, with the patient deciding who can see what.</p>
            <div className="lh-actions">
              <a className="lh-button lh-intro-primary" href="#role-workspaces">Explore workspaces</a>
              <a className="lh-button lh-intro-secondary" href="#how-it-works">See how it works</a>
            </div>
          </div>
          <figure className="lh-intro-visual">
            <div className="lh-intro-photo">
              <Image src={consultation} alt="A clinician speaks with a patient in a consultation room" fill priority sizes="(max-width: 800px) 100vw, 50vw" />
            </div>
            <figcaption className="lh-consent-example">
              <div className="lh-consent-header">
                <span className="lh-consent-icon"><LockKeyhole aria-hidden="true" /></span>
                <div><small>Example consent</small><strong>Follow-up consultation</strong></div>
                <span className="lh-consent-status"><Check aria-hidden="true" /> Approved</span>
              </div>
              <dl>
                <div><dt>Scope</dt><dd>Lab observations</dd></div>
                <div><dt>Access window</dt><dd>60 minutes</dd></div>
              </dl>
            </figcaption>
          </figure>
        </div>
        <ul className="lh-wrap lh-intro-principles" aria-label="How the exchange works" role="list">
          {exchangePrinciples.map(({ icon: Icon, title, detail }) => <li key={title}>
            <Icon aria-hidden="true" /><div><strong>{title}</strong><p>{detail}</p></div>
          </li>)}
        </ul>
      </section>
      <CinematicHero />
      <JourneyProvider>
        <StoryChapters />
        <section className="lh-band lh-section" id="journey" aria-label="Experience Arun’s journey">
          <div className="lh-wrap">
            <SectionIntro label="Interactive story" title="Experience Arun’s journey">Follow the problem, make the decisions and see what changes when Arun approves, denies or revokes access.</SectionIntro>
            <PatientJourney />
          </div>
        </section>
      </JourneyProvider>

      <section className="lh-wrap lh-section" id="how-it-works" aria-label="How LankaHealthChain works">
        <SectionIntro title="The five stages of record exchange">Follow a single blood test from its creation to a consented read at another hospital.</SectionIntro>
        <HowExplorer />
        <details className="lh-details lh-more-workflows">
          <summary>Explore referrals, onboarding, investigations and research</summary>
          <LandingWorkflows />
        </details>
      </section>

      <div id="technology" className="lh-tech-band">
        <section className="lh-wrap lh-section lh-tech-section" id="cardano" aria-label="Cardano integrity">
          <div>
            <p className="lh-tech-label"><GitBranch aria-hidden="true" /> Cardano integrity</p>
            <SectionIntro title="Verify integrity. Keep medical records private.">A Merkle root represents a batch of record commitments. An inclusion proof lets someone check a particular revision against that batch.</SectionIntro>
            <ol className="lh-tech-path"><li>Canonical record</li><li>Randomized commitment</li><li>Merkle root</li><li>Cardano batch anchor</li></ol>
            <p>Batching can reduce anchoring transactions. Clinical contents, patient identifiers and nonces stay off-chain. The proof checks consistency with the committed revision. A clinician evaluates the record’s medical accuracy.</p>
            <p>This exhibit computes a local proof. One synthetic batch has also been confirmed on Cardano Preprod and its exact revision verified. Each new batch still needs an authorized operator submission and confirmation.</p>
          </div>
          <MerkleExplorer />
        </section>
        <section className="lh-wrap lh-section lh-tech-section" id="midnight" aria-label="Midnight consent">
          <div>
            <p className="lh-tech-label violet"><LockKeyhole aria-hidden="true" /> Midnight consent</p>
            <SectionIntro title="Patient consent without public exposure.">Midnight uses Compact circuits to verify patient signatures and manage opaque grant and revocation state. The application checks doctor eligibility, hospital assignment and record scope.</SectionIntro>
            <p>The interactive exhibit below is a local simulation. Separately, an isolated Ledger 9 test completed the synthetic grant and revocation flow. Public testnet deployment, patient-held witness integration and production acceptance are still required before clinical use.</p>
          </div>
          <MidnightExplorer />
        </section>
      </div>

      <section className="lh-wrap lh-section lh-architecture-layout" id="architecture" aria-label="System architecture explorer">
        <div>
          <SectionIntro label="System architecture" title="Engineered for secure healthcare interoperability">Explore the path from a signed-in clinician to FHIR storage, then follow the separate integrity and consent infrastructure.</SectionIntro>
          <div className="lh-architecture-note"><Code2 aria-hidden="true" /><p>Next.js → Keycloak → NestJS → PostgreSQL<br />The worker prepares proof batches from the database outbox.</p></div>
        </div>
        <ArchitectureExplorer />
      </section>

      <section className="lh-band lh-section" id="role-workspaces" tabIndex={-1} aria-label="Portal sign-in and role dashboards">
        <div className="lh-wrap">
          <SectionIntro title="Sign in to a portal">Choose your role and sign in with your assigned Keycloak account.</SectionIntro>
          <PortalDirectory id="portal-sign-ins" showDescriptions />
          <h3 className="lh-preview-heading" id="dashboard-previews">Preview the role dashboards</h3>
          <RoleShowcase />
        </div>
      </section>

      <section className="lh-wrap lh-section lh-architecture-layout" id="security" aria-label="Security and privacy">
        <div>
          <SectionIntro label="Security and privacy" title="Privacy is built into the architecture.">Keycloak establishes who is signed in. The exchange API uses role, membership and consent to determine which records that person can access.</SectionIntro>
          <p className="lh-muted">Records stay off-chain. The API checks integrity and logs access outcomes. A clinical deployment requires separate institutional, operational and privacy validation.</p>
        </div>
        <SecurityExplorer />
      </section>

      <section className="lh-band lh-section" id="product-demo" aria-label="Product demonstration">
        <div className="lh-wrap lh-demo-banner">
          <div><SectionIntro title="See LankaHealthChain in action">Try a request, review its scope, run the simulated exchange and observe how revocation blocks later reads. You can also open the six authenticated workspaces.</SectionIntro></div>
          <div className="lh-actions"><Link href="/demo" className="lh-button">Explore demo <ArrowRight aria-hidden="true" /></Link><a className="lh-button lh-secondary" href="#role-workspaces">Portal logins</a></div>
        </div>
      </section>

      <section className="lh-wrap lh-section" id="project" aria-label="Project status">
        <SectionIntro title="Project status">LankaHealthChain began at UniHack Sri Lanka 2026. The demo uses synthetic records.</SectionIntro>
        <ul className="lh-project-status">
          {projectStatus.map(({ title, detail, icon: Icon }) => <li key={title}><Icon aria-hidden="true" /><div><h3>{title}</h3><p>{detail}</p></div></li>)}
        </ul>
      </section>

      <section className="lh-band lh-section" id="faq" aria-label="Frequently asked questions">
        <div className="lh-wrap lh-architecture-layout">
          <SectionIntro title="Questions about the exchange" />
          <div className="lh-faq">
            {questions.map(([question, answer]) => <details className="lh-details" key={question}><summary>{question}<ChevronDown aria-hidden="true" /></summary><p>{answer}</p></details>)}
          </div>
        </div>
      </section>

      <FutureVision />
      <section className="lh-wrap lh-section lh-final" aria-label="Explore LankaHealthChain">
        <SectionIntro title="Healthcare should be connected. Privacy should remain protected.">Explore how patient-controlled access and interoperable records can support more connected care.</SectionIntro>
        <div className="lh-actions"><a className="lh-button" href="#journey">Experience the patient journey <ArrowRight aria-hidden="true" /></a><a className="lh-button lh-secondary" href="#architecture">Explore the architecture</a></div>
      </section>
    </main>
    <footer className="lh-footer">
      <div className="lh-wrap">
        <div className="lh-footer-grid">
          <div><Brand /><p>Your health. Your records. Your control.</p><p>UniHack Sri Lanka 2026</p></div>
          <nav aria-label="Footer navigation">{navigation.map(([label, target]) => <a key={target} href={target}>{label}</a>)}<Link href="/demo">Explore demo</Link></nav>
        </div>
        <p className="lh-footer-disclaimer">Arun and the other characters are fictional. Hospital scenes, records and consent decisions on this public page use synthetic examples.</p>
      </div>
    </footer>
  </div>;
}
