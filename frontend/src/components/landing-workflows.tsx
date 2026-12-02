'use client';

import { useState, type KeyboardEvent } from 'react';
import { Icon, type IconName } from './icon';

const workflows = [
  {
    id: 'exchange',
    label: 'Record exchange',
    icon: 'lock',
    title: 'Share records across hospitals',
    summary: 'When a patient visits a second hospital, their treating doctor can request relevant records from the network.',
    steps: [
      { title: 'Document care', description: 'At the first hospital, a verified doctor records a visit or result for a locally enrolled patient. Updates create a new FHIR revision.' },
      { title: 'Request access', description: 'The treating doctor specifies the purpose, record types and requested duration from their active hospital assignment.' },
      { title: 'Review and decide', description: 'The patient reviews the request and approves or declines it. Approval creates a time-limited consent for that doctor and hospital.' },
      { title: 'Read and review', description: 'The API checks consent on each exchange and logs the outcome. The patient can review access history or revoke consent to stop future reads.' },
    ],
  },
  {
    id: 'referrals',
    label: 'Referrals',
    icon: 'referral',
    title: 'Coordinate a referral',
    summary: 'A referral helps a patient and two care teams coordinate the next step in treatment.',
    steps: [
      { title: 'Create a referral', description: 'The sending doctor selects the destination hospital and enters the reason for referral.' },
      { title: 'Share with the destination', description: 'The patient sees the referral in their workspace and chooses when to share it.' },
      { title: 'Accept and close', description: 'An eligible clinician at the destination accepts the referral once the patient is enrolled there. The clinician can close it after follow-up.' },
    ],
    note: 'Access to records from another hospital follows the separate consent workflow.',
  },
  {
    id: 'onboarding',
    label: 'Hospital onboarding',
    icon: 'hospital',
    title: 'Bring a hospital into the network',
    summary: 'The network and hospital administrators verify who can act on behalf of each institution.',
    steps: [
      { title: 'Review the hospital', description: 'The network administrator reviews the application, activates the institution and issues a one-time setup link to its assigned administrator.' },
      { title: 'Verify clinicians', description: 'The hospital administrator manages departments and clinician invitations, verifies licenses, and activates eligible staff for that hospital.' },
      { title: 'Enroll patients', description: 'Staff verify identity before linking a hospital enrollment to an existing network patient profile. Ambiguous matches go to registry review.' },
    ],
  },
  {
    id: 'audit',
    label: 'Audit and investigations',
    icon: 'audit',
    title: 'Investigate a reported access event',
    summary: 'Patients and auditors have different views of recorded access activity.',
    steps: [
      { title: 'Flag an event', description: 'A patient reviews their access history and reports an event that needs investigation.' },
      { title: 'Review redacted evidence', description: 'The auditor reviews the case alongside de-identified access outcomes and administrative audit events.' },
      { title: 'Track the investigation', description: 'The auditor updates the investigation status. Clinical payloads and patient identifiers stay outside the auditor view.' },
    ],
  },
  {
    id: 'research',
    label: 'Research access',
    icon: 'research',
    title: 'Review a research proposal',
    summary: 'The demo supports approved aggregate research using synthetic records.',
    steps: [
      { title: 'Submit a proposal', description: 'A researcher describes the purpose and scope of the request in the Researcher workspace.' },
      { title: 'Approve a limited grant', description: 'The network administrator reviews the proposal and can approve an expiring grant with an aggregate snapshot.' },
      { title: 'Explore eligible counts', description: 'The researcher sees eligible totals by resource category. Small groups are suppressed and patient-level rows stay private.' },
    ],
  },
] satisfies {
  id: string;
  label: string;
  icon: IconName;
  title: string;
  summary: string;
  steps: { title: string; description: string }[];
  note?: string;
}[];

export function LandingWorkflows() {
  const [active, setActive] = useState(0);

  function switchTab(event: KeyboardEvent<HTMLButtonElement>, index: number) {
    const last = workflows.length - 1;
    let target;

    switch (event.key) {
      case 'ArrowUp': target = index === 0 ? last : index - 1; break;
      case 'ArrowDown': target = index === last ? 0 : index + 1; break;
      case 'Home': target = 0; break;
      case 'End': target = last; break;
      default: return;
    }

    event.preventDefault();
    setActive(target);
    document.getElementById(`workflow-tab-${workflows[target].id}`)?.focus();
  }

  return (
    <div className="lhc-workflow-explorer">
      <div className="lhc-workflow-tabs" role="tablist" aria-label="Workflows" aria-orientation="vertical">
        {workflows.map(({ id, label, icon }, index) => (
          <button
            key={id}
            type="button"
            id={`workflow-tab-${id}`}
            role="tab"
            aria-controls={`workflow-panel-${id}`}
            aria-selected={active === index}
            tabIndex={active === index ? 0 : -1}
            onClick={() => setActive(index)}
            onKeyDown={event => switchTab(event, index)}
          >
            <Icon name={icon} />
            {label}
            <Icon name="chevron" />
          </button>
        ))}
      </div>

      {workflows.map(({ id, title, summary, steps, note }, index) => (
        <div
          className="lhc-workflow-panel"
          key={id}
          id={`workflow-panel-${id}`}
          role="tabpanel"
          aria-labelledby={`workflow-tab-${id}`}
          tabIndex={0}
          hidden={active !== index}
        >
          <h3>{title}</h3>
          <p>{summary}</p>
          <ol className="lhc-workflow-steps" role="list">
            {steps.map(({ title, description }, step) => (
              <li key={title}>
                <span aria-hidden="true">{step + 1}</span>
                <div><h4>{title}</h4><p>{description}</p></div>
              </li>
            ))}
          </ol>
          {note && <p className="lhc-workflow-note"><Icon name="lock" /> {note}</p>}
        </div>
      ))}
    </div>
  );
}
