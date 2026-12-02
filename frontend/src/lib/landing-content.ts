export const navigation = [
  ['Portal logins', '#role-workspaces'],
  ['Story', '#story'], ['The problem', '#problem'], ['How it works', '#how-it-works'],
  ['Technology', '#technology'], ['Architecture', '#architecture'], ['Security', '#security'],
] as const;

export const howStages = [
  { title: 'Create a medical record', simple: 'Dr. Kavitha saves a blood test in Northern Hospital’s system.', technical: 'An active doctor records a FHIR R4 Observation for an enrolled patient. The API validates the resource and binds its patient reference to the verified enrollment.' },
  { title: 'Keep the record off-chain', simple: 'The hospital’s system holds the result. It is shared only through authorized channels.', technical: 'Core PostgreSQL stores revisioned FHIR for newly enrolled hospitals. Approved adapters retrieve existing records from separate legacy PostgreSQL databases.' },
  { title: 'Prepare an integrity proof', simple: 'A cryptographic fingerprint lets a reader check whether a shared version has changed.', technical: 'The outbox worker prepares salted SHA-256 commitments and Merkle inclusion proofs. A confirmed Cardano batch root can provide independent evidence.' },
  { title: 'Request and evaluate access', simple: 'Dr. Anjali asks for the blood test. Arun decides whether to grant temporary access.', technical: 'NestJS checks the verified Keycloak token, active hospital membership, role, purpose, scope and expiration. The current demo evaluates consent locally. Midnight verification is planned.' },
  { title: 'Exchange and check the record', simple: 'An approved request returns only the permitted record. Arun can see the access event.', technical: 'The API enforces scope and checks stored commitments against the requested version. Access outcomes are logged. Confirmed anchors, when available, can be verified separately.' },
] as const;

export const architecture = [
  { name: 'Frontend', stack: 'Next.js · React · TypeScript', status: 'Implemented', detail: 'The App Router serves this public page and six role workspaces. React handles local interactions and Tailwind supports shared UI styling.', data: 'Synthetic demo state and role-specific UI.', connection: 'Starts sign-in through Keycloak and sends authenticated REST requests to NestJS.' },
  { name: 'Authentication', stack: 'Keycloak · OpenID Connect', status: 'Verified locally', detail: 'Keycloak signs users in and issues access tokens through the authorization code flow with PKCE. NestJS validates tokens and applies application policy.', data: 'Account identity, access token and realm roles.', connection: 'Binds a verified token subject to the caller’s role and database membership.' },
  { name: 'Backend', stack: 'NestJS · Node.js · REST', status: 'Verified locally', detail: 'The API discovers eligible records, enforces scope, coordinates consent, and records audit outcomes.', data: 'Access requests, grant state and authorized clinical resources.', connection: 'Reads and writes Core through Prisma and calls allowlisted legacy adapters where needed.' },
  { name: 'Data', stack: 'PostgreSQL · Prisma', status: 'Verified locally', detail: 'Core tracks the patient and hospital registry, versioned records, jobs and audit events. Existing legacy adapter databases retain separate database owners.', data: 'Off-chain FHIR revisions, institutional memberships and opaque identity references.', connection: 'Provides scoped database access to the API and durable outbox work to the worker.' },
  { name: 'Interoperability', stack: 'HL7 FHIR R4', status: 'Verified locally', detail: 'The application handles record types including Observation, DiagnosticReport, Encounter and MedicationRequest. Patient, Practitioner and Organization are FHIR reference concepts. Identity and institutions are also modeled in the platform registry.', data: 'Structured resources and references. Full clinical profile validation remains deployment work.', connection: 'Provides a common format across Core and hospital adapters.' },
  { name: 'Record integrity', stack: 'Cardano · Merkle batching', status: 'Verified offline', detail: 'The worker prepares inclusion proofs offline. Operator tools can prepare Cardano Preprod submission. A funded, confirmed testnet submission is still pending.', data: 'Off-chain commitments and proofs. Only batch-level metadata is intended for the public chain.', connection: 'The worker consumes outbox jobs and an independent operator submits a reviewed root.' },
  { name: 'Private consent', stack: 'Midnight · Compact', status: 'Prototype compiled', detail: 'Compact circuits model opaque consent grant keys, expiry and revocation. Deployment, patient-held witness integration and finalized-state verification remain open.', data: 'Proposed opaque grant state and privately held witness.', connection: 'The planned verifier would supplement the API’s existing role, hospital and scope checks.' },
  { name: 'Infrastructure', stack: 'Docker Compose · Worker', status: 'Verified locally', detail: 'Compose brings up the synthetic demo, including Keycloak, Postgres, the API, hospital adapters and the outbox worker.', data: 'Environment-scoped configuration, queue jobs and private proof artifacts.', connection: 'Keeps service credentials out of the browser. Public clinical deployment requires additional controls.' },
] as const;

export const questions = [
  ['What is LankaHealthChain?', 'A Sri Lankan healthcare interoperability project. The synthetic demo shows how patients can authorize specific records to be shared across institutions.'],
  ['Why are hospital records fragmented?', 'Different organizations often use separate information systems and access policies. Arun’s story illustrates what happens when those systems have no exchange path.'],
  ['Does LankaHealthChain replace hospital databases?', 'The design connects participating systems and supports authorized clinical storage. Existing legacy adapters continue to serve records from separate databases.'],
  ['Why use Cardano?', 'A batch commitment on Cardano can provide an independent reference for checking whether a record revision matches an earlier commitment.'],
  ['Why use Midnight?', 'The proposed Compact contract would support verification of opaque consent state while keeping sensitive context and private witnesses off the public ledger.'],
  ['Are medical records stored on a blockchain?', 'The design keeps medical records, identifiers and nonces in authorized off-chain storage. Public Cardano metadata carries a batch-level commitment.'],
  ['How does patient consent work?', 'A doctor asks for specific records for a stated purpose and duration. Approval creates a scoped grant. The API checks it before each new exchange.'],
  ['Can a patient deny access?', 'Arun can deny the request in the public simulator. A denied request discloses no record.'],
  ['Can a patient revoke permission?', 'A patient can revoke approval to stop future reads under that grant. Previously accessed information may still be lawfully retained.'],
  ['How are doctors authenticated?', 'Doctors sign in through Keycloak. The API checks the token, clinical role and active hospital assignment before it evaluates a request.'],
  ['What is HL7 FHIR R4?', 'FHIR R4 is an HL7 standard for representing and exchanging health information using resources such as Observation for a laboratory result.'],
  ['Are real hospitals currently using LankaHealthChain?', 'This site demonstrates fictional patients, records and hospital scenarios. Clinical deployment would require institutional agreements and independent validation.'],
  ['Which features are functional?', 'Six workspaces and workflows including local consent, clinical revisions, referrals and audit were verified on a synthetic stack. Cardano proof preparation works offline and the Midnight prototype has compiled. Live ledger verification remains pending.'],
  ['How do I get a portal account?', 'Your hospital or network administrator can issue a one-time setup link. After setup, open the portal for your assigned role and sign in with Keycloak.'],
] as const;
