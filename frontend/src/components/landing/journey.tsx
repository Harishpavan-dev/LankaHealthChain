'use client';

import { createContext, useContext, useEffect, useReducer, useRef, useState, type Dispatch, type ReactNode } from 'react';
import { ArrowLeft, ArrowRight, Check, FileText, LockKeyhole, RotateCcw, ShieldCheck } from 'lucide-react';
import { canReadObservation, initialJourney, journeyReducer, request, sampleObservation, steps, type JourneyAction, type JourneyState } from '@/lib/landing-journey';

const JourneyContext = createContext<{ state: JourneyState; dispatch: Dispatch<JourneyAction> } | null>(null);

function useJourney() {
  const context = useContext(JourneyContext);
  if (!context) throw new Error('The patient journey requires its provider');
  return context;
}

export function JourneyProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(journeyReducer, initialJourney);
  return <JourneyContext.Provider value={{ state, dispatch }}>{children}</JourneyContext.Provider>;
}

export function StoryLabAction() {
  const { state, dispatch } = useJourney();
  const [working, setWorking] = useState(false);

  async function createRecord() {
    setWorking(true);
    await new Promise(resolve => setTimeout(resolve, 500));
    dispatch({ type: 'create' });
    setWorking(false);
  }

  return <div className="lh-story-action">
    <button className="lh-button lh-secondary" type="button" disabled={working || state.step > 0} onClick={createRecord}>
      <FileText aria-hidden="true" /> {working ? 'Preparing sample…' : 'Create sample blood test'}
    </button>
    <p role="status">{state.step > 0 ? 'Stored in the Northern Hospital simulation.' : working ? 'Laboratory simulation in progress.' : 'Fictional record, held in this page.'}</p>
  </div>;
}

export function StoryFragmentAction() {
  const { state, dispatch } = useJourney();

  function check() {
    if (state.step === 0) dispatch({ type: 'create' });
    dispatch({ type: 'fragment' });
  }

  return <div className="lh-story-action">
    <button className="lh-button lh-secondary" type="button" onClick={check}><LockKeyhole aria-hidden="true" /> Try to access previous record</button>
    <p role="status">{state.step > 1 ? 'Access unavailable through the disconnected system.' : 'Previous record is outside the local system.'}</p>
  </div>;
}

type JourneyCommand = Exclude<JourneyAction, { type: 'view' }>['type'];

const actions: Partial<Record<number, { label: string; type: JourneyCommand }>> = {
  0: { label: 'Create sample record', type: 'create' },
  1: { label: 'Try record access', type: 'fragment' },
  2: { label: 'Introduce the exchange', type: 'connect' },
  3: { label: 'Send access request', type: 'request' },
  5: { label: 'Run authorization checks', type: 'check' },
  6: { label: 'Exchange record', type: 'exchange' },
  7: { label: 'Check simulated integrity', type: 'integrity' },
  8: { label: 'Continue to revocation', type: 'continue' },
};

export const consentChecks = ['Verified doctor identity', 'Requesting institution', 'Authorized clinical role', 'Permitted record scope', 'Patient decision', 'Clinical purpose', 'Access expiry', 'Revocation status'];

export function RequestDetails({ compact = false }: { compact?: boolean }) {
  return <dl className="lh-request">
    {Object.entries(request).slice(compact ? 1 : 0).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
  </dl>;
}

export function PatientJourney({ integrityHref = '#cardano' }: { integrityHref?: string }) {
  const { state, dispatch } = useJourney();
  const heading = useRef<HTMLHeadingElement>(null);
  const moveFocus = useRef(false);
  const { view, step, consent } = state;
  const current = steps[view];
  const action = actions[view];
  const readable = canReadObservation(state);
  const status = {
    none: 'Awaiting request',
    pending: 'Decision pending',
    approved: 'Access approved',
    denied: 'Access denied',
    revoked: 'Access revoked',
  }[consent];

  function navigate(action: JourneyAction) {
    moveFocus.current = true;
    dispatch(action);
  }

  useEffect(() => {
    if (moveFocus.current) {
      moveFocus.current = false;
      heading.current?.focus();
    }
  }, [state]);

  return <div className="lh-journey-console">
    <div className="lh-console-header">
      <div><span className="lh-live-dot" /> Patient journey simulator</div>
      <span>Fictional data · Browser only</span>
    </div>
    <div className="lh-journey-layout">
      <ol className="lh-journey-steps" aria-label="Journey stages">
        {steps.map(({ title }, index) => <li key={title}>
          <button type="button" aria-current={index === view ? 'step' : undefined} disabled={index > step} onClick={() => navigate({ type: 'view', index })}>
            <span>{index < step ? <Check aria-hidden="true" /> : String(index + 1).padStart(2, '0')}</span>{title}
          </button>
        </li>)}
      </ol>
      <div className="lh-journey-main">
        <div className="lh-journey-meta"><span>{current.place}</span><span>Step {view + 1} of {steps.length}</span></div>
        <h3 id="lh-stage-heading" ref={heading} tabIndex={-1}>{current.title}</h3>
        <p className="lh-journey-actor">{current.actor}</p>
        <p>{current.body}</p>
        {view === 0 && step > 0 && <p className="lh-callout success"><Check aria-hidden="true" /> Sample blood test stored in Northern Hospital.</p>}
        {view === 1 && step > 1 && <p className="lh-callout warning"><LockKeyhole aria-hidden="true" /> Previous record unavailable through the disconnected system.</p>}
        {view === 2 && <div className="lh-mini-flow"><span>Northern</span><ArrowRight aria-hidden="true" /><span>Exchange</span><ArrowRight aria-hidden="true" /><span>Venus</span></div>}
        {(view === 3 || view === 4) && <RequestDetails />}
        {view === 5 && <ul className="lh-check-list">{consentChecks.map(check => <li key={check}><ShieldCheck aria-hidden="true" /> {check}</li>)}</ul>}
        {view === 6 && <div className="lh-mini-flow"><span>Northern Hospital</span><ArrowRight aria-hidden="true" /><span>FHIR Observation</span><ArrowRight aria-hidden="true" /><span>Venus Hospital</span></div>}
        {view === 7 && <p className="lh-callout"><ShieldCheck aria-hidden="true" /> Simulated integrity verification <a href={integrityHref}>Try the local Merkle proof</a></p>}
        {view === 8 && (readable ? <div className="lh-record-preview">
          <div><FileText aria-hidden="true" /> Previous blood test <span>Authorized</span></div>
          <pre>{JSON.stringify(sampleObservation, null, 2)}</pre>
        </div> : <p className="lh-callout warning"><LockKeyhole aria-hidden="true" /> Access blocked. The grant is no longer active.</p>)}
        <p className="lh-journey-feedback" role="status" aria-live="polite">{state.feedback || (view >= 3 ? status : '')}</p>
        <div className="lh-actions">
          {action && view === step && <button className="lh-button" type="button" onClick={() => navigate({ type: action.type })}>{action.label} <ArrowRight aria-hidden="true" /></button>}
          {view === 4 && consent === 'pending' && <>
            <button className="lh-button" type="button" onClick={() => navigate({ type: 'approve' })}>Approve access</button>
            <button className="lh-button lh-secondary" type="button" onClick={() => navigate({ type: 'deny' })}>Deny access</button>
          </>}
          {view === 4 && consent === 'denied' && <button className="lh-button lh-secondary" type="button" onClick={() => navigate({ type: 'retry' })}>Try a new request</button>}
          {view === 9 && consent === 'approved' && <button className="lh-button" type="button" onClick={() => navigate({ type: 'revoke' })}>Revoke access</button>}
          {view === 9 && consent === 'revoked' && <button className="lh-button lh-secondary" type="button" onClick={() => dispatch({ type: 'try-revoked' })}>Try reading again</button>}
        </div>
        <div className="lh-journey-nav" aria-label="Journey navigation">
          <button type="button" disabled={view === 0} onClick={() => navigate({ type: 'view', index: view - 1 })}><ArrowLeft aria-hidden="true" /> Back</button>
          <button type="button" disabled={view >= step} onClick={() => navigate({ type: 'view', index: view + 1 })}>Next <ArrowRight aria-hidden="true" /></button>
          <button type="button" onClick={() => navigate({ type: 'restart' })}><RotateCcw aria-hidden="true" /> Restart</button>
        </div>
      </div>
    </div>
  </div>;
}
