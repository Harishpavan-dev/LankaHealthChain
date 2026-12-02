export const steps = [
  { place: 'Northern Hospital', title: 'Create the blood test', actor: 'Dr. Kavitha', body: 'Save a sample blood test in the simulated Northern Hospital system.' },
  { place: 'Jaffna Teaching Hospital', title: 'Try to find the record', actor: 'Dr. Nilan', body: 'The two hospital systems have no direct exchange connection in this story.' },
  { place: 'LankaHealthChain', title: 'Connect the hospitals', actor: 'Arun and Pranav', body: 'Introduce an exchange layer so an authorized request can reach the source of the record.' },
  { place: 'Venus Hospital', title: 'Request access', actor: 'Dr. Anjali', body: 'Dr. Anjali requests only the previous blood test for a follow-up consultation.' },
  { place: 'Patient workspace', title: 'Make the consent decision', actor: 'Arun', body: 'Check who is requesting access, why they need it and when it will end.' },
  { place: 'Authorization', title: 'Evaluate the request', actor: 'Exchange API', body: 'The demo checks the approved grant against the doctor, hospital, record and access window.' },
  { place: 'Hospital exchange', title: 'Exchange the permitted record', actor: 'Northern Hospital → Venus Hospital', body: 'The exchange returns a synthetic FHIR Observation within the scope of the active grant.' },
  { place: 'Integrity', title: 'Check the commitment', actor: 'Integrity verifier', body: 'A live check would compare the revision’s proof against an independently confirmed batch root. This step demonstrates the result with a local fixture.' },
  { place: 'Doctor workspace', title: 'View the record', actor: 'Dr. Anjali', body: 'A previous result gives the clinician more context for the consultation.' },
  { place: 'Patient workspace', title: 'Revoke access', actor: 'Arun', body: 'Revoke the grant, then try the same read. Earlier information the clinician lawfully retained may still exist.' },
] as const;

export const request = {
  'Patient': 'Arun',
  'Requesting doctor': 'Dr. Anjali',
  'Requesting hospital': 'Venus Hospital',
  'Source hospital': 'Northern Hospital',
  'Record scope': 'Previous blood test',
  'Purpose': 'Medical consultation',
  'Access window': '60 minutes from approval',
};

export const sampleObservation = {
  id: 'demo-blood-test-001',
  resourceType: 'Observation',
  status: 'final',
  code: { text: 'Blood test panel (synthetic)' },
  subject: { reference: 'Patient/demo-arun' },
} as const;

export type JourneyState = {
  step: number;
  view: number;
  consent: 'none' | 'pending' | 'approved' | 'denied' | 'revoked';
  feedback: string;
};

export type JourneyAction =
  | { type: 'create' | 'fragment' | 'connect' | 'request' | 'approve' | 'deny' | 'check' | 'exchange' | 'integrity' | 'continue' | 'revoke' | 'try-revoked' | 'retry' | 'restart' }
  | { type: 'view'; index: number };

export const initialJourney: JourneyState = { step: 0, view: 0, consent: 'none', feedback: '' };

const moves = {
  create: [0, 'Sample blood test stored at Northern Hospital.'],
  fragment: [1, 'Previous record unavailable through the disconnected system.'],
  connect: [2, 'The demo hospital systems are connected through the exchange.'],
  request: [3, 'Dr. Anjali’s request is ready for Arun to review.'],
  check: [5, 'Simulated identity, role, hospital, scope and consent checks passed.'],
  exchange: [6, 'The simulated exchange returned the permitted FHIR Observation.'],
  integrity: [7, 'Simulated integrity verification complete.'],
  continue: [8, 'Arun can revoke this access from his workspace.'],
} as const;

export function canReadObservation(state: JourneyState): boolean {
  return state.step >= 8 && state.consent === 'approved';
}

export function journeyReducer(state: JourneyState, action: JourneyAction): JourneyState {
  switch (action.type) {
    case 'restart':
      return { ...initialJourney, feedback: 'Arun’s journey restarted.' };
    case 'view':
      return action.index >= 0 && action.index <= state.step && Number.isInteger(action.index)
        ? { ...state, view: action.index, feedback: '' }
        : state;
    case 'approve':
    case 'deny':
      if (state.step !== 4 || state.consent !== 'pending') return state;
      return action.type === 'approve'
        ? { step: 5, view: 5, consent: 'approved', feedback: 'Arun approved 60 minutes of access for this blood test.' }
        : { ...state, consent: 'denied', feedback: 'Arun denied access. The record stayed private.' };
    case 'retry':
      return state.consent === 'denied' ? { step: 3, view: 3, consent: 'none', feedback: 'You can send a fresh request.' } : state;
    case 'revoke':
      return state.step === 9 && state.consent === 'approved'
        ? { ...state, consent: 'revoked', feedback: 'Arun revoked permission. Future reads under this grant are blocked.' }
        : state;
    case 'try-revoked':
      return state.consent === 'revoked' ? { ...state, feedback: 'Read blocked. This request’s consent has been revoked.' } : state;
    default: {
      const [required, feedback] = moves[action.type];
      if (state.step !== required || (required >= 5 && state.consent !== 'approved')) return state;
      return { step: required + 1, view: required + 1, consent: action.type === 'request' ? 'pending' : state.consent, feedback };
    }
  }
}
