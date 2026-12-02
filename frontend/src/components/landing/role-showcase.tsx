'use client';

import Link from 'next/link';
import { useState } from 'react';
import { ArrowRight, ClipboardList, LockKeyhole, Monitor, ShieldCheck } from 'lucide-react';
import { workspaces } from '@/lib/workspaces';
import { Icon } from '@/components/icon';

const previews = [
  { context: 'Arun', sections: [['Health history', 'Previous blood test recorded at Northern Hospital'], ['Access requests', 'Review Dr. Anjali’s request for lab observations'], ['Access history', 'Review activity or revoke an active grant']] },
  { context: 'Dr. Anjali', sections: [['Patient record lookup', 'Discover eligible records and request scoped access'], ['Permitted records', 'Open authorized FHIR resources and check available integrity evidence'], ['Care coordination', 'Record consultations and coordinate referrals']] },
  { context: 'Network operations', sections: [['Hospital applications', 'Review onboarding and hospital status'], ['Request policy', 'Configure the approval deadline for new requests'], ['Worker monitoring', 'Review proof preparation and outbox health']] },
  { context: 'Hospital operations', sections: [['Departments', 'Manage departments for the assigned institution'], ['Clinician enrollment', 'Verify and activate eligible doctors'], ['Account invitations', 'Issue one-time setup links']] },
  { context: 'Security review', sections: [['Access events', 'Inspect de-identified outcomes'], ['Administrative events', 'Review institutional policy changes'], ['Investigations', 'Track reported access cases']] },
  { context: 'Synthetic research', sections: [['Research proposals', 'Submit a project purpose and duration'], ['Aggregate snapshot', 'View eligible counts by resource type'], ['Grant access', 'Use a time-limited approval with small-group suppression']] },
];

export function RoleShowcase() {
  const [active, setActive] = useState(0);
  const role = workspaces[active];
  const preview = previews[active];

  return <div className="lh-role-layout">
    <div className="lh-role-picker" role="group" aria-label="Select a role preview">
      {workspaces.map(({ name, icon }, index) => <button type="button" key={name} aria-pressed={active === index} onClick={() => setActive(index)}><Icon name={icon} />{name}<ArrowRight aria-hidden="true" /></button>)}
    </div>
    <div className="lh-product-frame" aria-live="polite">
      <div className="lh-product-top"><span><Monitor aria-hidden="true" /> {role.name} workspace</span><span>Synthetic preview</span></div>
      <div className="lh-product-content">
        <header><span>{preview.context}</span><h3>{role.name}</h3><p>{role.description}</p></header>
        {preview.sections.map(([title, description], index) => {
          const Icon = [ClipboardList, LockKeyhole, ShieldCheck][index];
          return <div className="lh-product-row" key={title}><Icon aria-hidden="true" /><div><strong>{title}</strong><p>{description}</p></div></div>;
        })}
        <Link className="lh-button lh-secondary" href={role.href}>Open {role.name} workspace <ArrowRight aria-hidden="true" /></Link>
      </div>
    </div>
  </div>;
}
