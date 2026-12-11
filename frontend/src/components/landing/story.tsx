import Image from 'next/image';
import { ArrowDown, ArrowRight, Binary, Check, FileText, Hospital, Link2, LockKeyhole, Network, ShieldCheck, Unplug, UserRound } from 'lucide-react';
import { type ReactNode } from 'react';
import { Brand } from '@/components/workspace-frame';
import { StoryFragmentAction, StoryLabAction } from './journey';

export function SectionIntro({ label, title, children }: { label?: string; title: string; children?: ReactNode }) {
  return <header className="lh-section-intro">
    {label && <p className="lh-label">{label}</p>}
    <h2>{title}</h2>
    {children && <p>{children}</p>}
  </header>;
}

export function CinematicHero() {
  return <section className="lh-hero" id="story" tabIndex={-1} aria-labelledby="lh-hero-title">
    <div className="lh-wrap lh-hero-layout">
      <div className="lh-hero-copy">
        <p className="lh-label"><span className="lh-live-dot" /> UniHack Sri Lanka 2026</p>
        <h2 id="lh-hero-title">Your Health.<br />Your Records.<br />Your Control.</h2>
        <p>Medical history should be available when it matters, securely and with the patient’s permission. Discover a privacy-preserving approach to sharing records across hospitals in Sri Lanka.</p>
        <div className="lh-actions">
          <a className="lh-button" href="#meet-arun">Meet Arun <ArrowDown aria-hidden="true" /></a>
          <a className="lh-button lh-secondary" href="#architecture">Explore the architecture</a>
        </div>
        <div className="lh-hero-tech" aria-label="Core technologies">
          <span><Binary aria-hidden="true" /> Cardano</span>
          <span><LockKeyhole aria-hidden="true" /> Midnight</span>
          <span><FileText aria-hidden="true" /> HL7 FHIR R4</span>
        </div>
      </div>
      <div className="lh-hero-visual">
        <figure className="lh-portrait">
          <Image src="/story/arun-hero.webp" alt="Arun, the fictional software engineer, in his Jaffna home office" width={1254} height={1254} sizes="(max-width: 800px) 100vw, 50vw" />
          <figcaption><strong>Arun</strong><span>Software engineer and patient</span></figcaption>
        </figure>
        <div className="lh-hero-network" aria-label="Conceptual hospital network and its protections">
          <div className="lh-network-hospitals">
            {['Northern', 'Jaffna', 'Venus'].map(hospital => <span key={hospital}><Hospital aria-hidden="true" /> {hospital}</span>)}
          </div>
          <div className="lh-network-core"><Network aria-hidden="true" /> Secure exchange</div>
          <div className="lh-network-items"><span><FileText aria-hidden="true" /> Medical record</span><span><LockKeyhole aria-hidden="true" /> Patient consent</span><span><ShieldCheck aria-hidden="true" /> Integrity check</span></div>
        </div>
      </div>
    </div>
    <div className="lh-wrap lh-hero-caption"><span>A patient’s story. A developer’s solution.</span><span>Fictional characters and synthetic records</span></div>
  </section>;
}

function Scene({ image, alt, caption, id, className = '', children }: { image: string; alt: string; caption: string; id?: string; className?: string; children: ReactNode }) {
  return <section className={`lh-scene lh-reveal ${className}`} id={id} aria-label={caption}>
    <figure className="lh-scene-picture">
      <Image src={`/story/${image}.webp`} alt={alt} width={764} height={337} sizes="(max-width: 800px) 100vw, 52vw" />
      <figcaption>{caption}</figcaption>
    </figure>
    <div className="lh-scene-copy">{children}</div>
  </section>;
}

function Dialogue({ lines }: { lines: [string, string][] }) {
  return <div className="lh-dialogue">
    {lines.map(([name, line]) => <blockquote key={line}><cite>{name}</cite><p>“{line}”</p></blockquote>)}
  </div>;
}

export function StoryChapters() {
  return <div className="lh-wrap lh-section lh-story" id="meet-arun">
    <Scene image="arun-working" alt="Arun working on his laptop beside a window" caption="Jaffna · Arun’s home office">
      <SectionIntro label="A patient’s story" title="Meet Arun. A software engineer. A patient.">Arun works in software engineering and cybersecurity. When he starts feeling unwell, he discovers how hard it can be to access his own medical history.</SectionIntro>
      <div className="lh-story-fact"><UserRound aria-hidden="true" /><div><strong>Arun, 27</strong><span>Software engineer and cybersecurity professional</span></div></div>
      <div className="lh-story-fact lh-reveal"><Hospital aria-hidden="true" /><div><strong>Upcoming appointment</strong><span>Initial consultation at Northern Hospital</span></div></div>
    </Scene>
    <Scene image="northern-consultation" alt="Dr. Kavitha explains the blood test to Arun during their consultation" caption="Northern Hospital · Fictional setting">
      <SectionIntro label="The first hospital visit" title="One visit. One important medical record.">Dr. Kavitha listens to Arun’s concerns. She recommends a blood test, and Northern Hospital records the result in its own system.</SectionIntro>
      <Dialogue lines={[['Dr. Kavitha', 'Arun, I’d like to run a blood test.'], ['Arun', 'Of course, Doctor.']]} />
      <StoryLabAction />
    </Scene>
    <Scene id="problem" image="jaffna-consultation" alt="Dr. Nilan and Arun talk at the second hospital" caption="Jaffna Teaching Hospital · Fictional scenario">
      <SectionIntro label="The records problem" title="Different hospital. Same patient. Missing information.">In this scenario, Dr. Nilan needs an earlier result. The two hospitals use separate systems and have no direct way to exchange it.</SectionIntro>
      <Dialogue lines={[['Dr. Nilan', 'Have you had any recent blood tests?'], ['Arun', 'Yes, Northern Hospital has them.'], ['Dr. Nilan', 'I can’t access those records directly.']]} />
      <div className="lh-disconnected"><span><Hospital aria-hidden="true" /> Northern Hospital</span><Unplug aria-hidden="true" /><span><Hospital aria-hidden="true" /> Jaffna Teaching Hospital</span></div>
      <StoryFragmentAction />
    </Scene>
    <Scene image="arun-at-night" alt="Arun studies hospital papers and a network diagram at night" caption="Jaffna · Later that evening">
      <SectionIntro label="Seeing the bigger issue" title="When a developer becomes a patient, the problem looks different.">At his desk that evening, Arun sketches the distance between two hospital systems. Access depends on the institutions’ ability to coordinate and on knowing who is allowed to read what.</SectionIntro>
      <Dialogue lines={[['Arun', 'Why can’t hospitals securely share medical information when patients need it?']]} />
    </Scene>
    <Scene image="arun-and-pranav" alt="Arun and Pranav work together at a laptop in Jaffna" caption="Jaffna · Engineering workspace">
      <SectionIntro label="A developer’s solution" title="One problem. Two software engineers. A new idea.">Pranav, 26, is Arun’s friend and engineering partner. Together they sketch how to authenticate clinicians, let patients make access decisions, and verify revisions that cross hospital boundaries.</SectionIntro>
      <Dialogue lines={[['Arun', 'What if patients could control who accesses their medical records?'], ['Pranav', 'How can we verify that medical records haven’t been altered?']]} />
      <ul className="lh-story-checks">{['Secure identity', 'Patient consent', 'Authorized exchange', 'Integrity verification'].map(item => <li key={item}><Check aria-hidden="true" /> {item}</li>)}</ul>
    </Scene>
    <section className="lh-foundation lh-reveal" aria-label="Introducing LankaHealthChain">
      <div>
        <Brand />
        <SectionIntro title="Introducing LankaHealthChain">Arun and Pranav design an exchange that keeps medical records in authorized off-chain storage. A verified doctor requests a specific record, the patient decides, and the system can check the record’s integrity.</SectionIntro>
        <Dialogue lines={[['Arun', 'Existing hospital systems should keep control of their records.'], ['Pranav', 'We can help those systems communicate securely.']]} />
      </div>
      <div>
        <ol className="lh-foundation-flow" aria-label="How the proposed exchange connects institutions">
          <li><UserRound aria-hidden="true" /><span>Arun reviews the request</span></li>
          <li><LockKeyhole aria-hidden="true" /><span>Patient consent sets the scope</span></li>
          <li><Link2 aria-hidden="true" /><span>LankaHealthChain retrieves the permitted record</span></li>
          <li><ShieldCheck aria-hidden="true" /><span>The API checks the revision before sharing it</span></li>
        </ol>
        <div className="lh-story-technology">
          <h3 className="lh-tech-label"><Binary aria-hidden="true" /> Cardano checks the record version</h3>
          <p>When Northern Hospital registers Arun’s blood test with the exchange, the app creates a digital fingerprint for that version. A confirmed Cardano batch gives Venus Hospital an independent reference to check that the result it receives matches the registered version.</p>
          <details className="lh-details">
            <summary>How the Merkle proof works</summary>
            <p>A private random value (nonce) is mixed into the SHA-256 fingerprint. A background worker combines fingerprints into one Merkle root. The Cardano Preprod transaction carries the batch root and batch metadata. The report, nonce and inclusion proof stay off-chain.</p>
            <p>The inclusion proof ties Arun’s exact blood-test revision to that root. If a result changes, the fingerprint changes and the proof fails. Local proof checks passed, and one synthetic batch has been confirmed and verified on Preprod. Each new batch still requires authorized operator submission.</p>
          </details>
          <a href="#cardano">Try the local Merkle proof</a>
        </div>
      </div>
    </section>
    <Scene image="venus-consultation" alt="Dr. Anjali explains a record request to Arun using a tablet" caption="Venus Hospital · Fictional setting">
      <SectionIntro label="Consent in practice" title="A doctor asks. A patient decides.">Dr. Anjali requests Arun’s previous blood test for a follow-up consultation. Arun can deny the request or approve access for 60 minutes from the time he approves. Expiry or revocation blocks future reads under that grant.</SectionIntro>
      <div className="lh-story-technology">
        <h3 className="lh-tech-label violet"><LockKeyhole aria-hidden="true" /> Midnight would verify Arun’s consent</h3>
        <p>In Arun and Pranav’s design, a zero-knowledge proof would let the exchange verify that the grant is active while Arun’s secret and the consultation details stay private. The API still checks who is asking, their hospital and clinical role, the purpose, the scope and the access window.</p>
        <details className="lh-details">
          <summary>How the private grant works</summary>
          <p>The Compact prototype uses a secret intended to stay on Arun’s device and a commitment to the request scope to derive an opaque grant key. The contract records whether that key is active. Approval activates the grant, verification checks its state, and revocation switches it off. The 60-minute expiry is an API check.</p>
          <p>In the story demo, approval and revocation run in the browser as a simulation. Separately, the compiled Compact contract completed a synthetic grant and revocation flow on an isolated Ledger 9 network. Public testnet deployment and live proof verification remain.</p>
        </details>
        <a href="#midnight">Try the local consent simulation</a>
      </div>
      <p className="lh-story-outcome">Even with Arun’s permission, a fingerprint mismatch stops the API from sharing the result. After Arun revokes permission, the grant can no longer authorize a read of that same revision.</p>
      <a className="lh-button" href="#journey">Try the patient journey <ArrowRight aria-hidden="true" /></a>
    </Scene>
  </div>;
}

export function FutureVision() {
  return <section className="lh-vision lh-reveal" id="vision" aria-label="Future vision">
    <div className="lh-wrap lh-vision-layout">
      <figure><Image src="/story/jaffna-vision.webp" alt="Arun and Pranav look over Jaffna at sunset" width={1500} height={844} sizes="(max-width: 800px) 100vw, 55vw" /></figure>
      <div>
        <SectionIntro label="Future vision" title="One patient’s problem. A vision for connected healthcare.">Arun and Pranav imagine a future network where participating healthcare institutions can exchange records with patient permission.</SectionIntro>
        <Dialogue lines={[['Pranav', 'You started with a problem in your own medical journey.'], ['Arun', 'Every patient deserves secure access to their medical history, wherever they receive care.']]} />
      </div>
    </div>
  </section>;
}
