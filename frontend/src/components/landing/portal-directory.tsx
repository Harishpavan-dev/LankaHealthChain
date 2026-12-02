import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { Icon } from '@/components/icon';
import { workspaces } from '@/lib/workspaces';

export function PortalDirectory({ id, showDescriptions = false }: { id?: string; showDescriptions?: boolean }) {
  return <nav className="lh-portal-directory" id={id} tabIndex={id ? -1 : undefined} aria-label="Portal sign-in links">
    <ul role="list">
      {workspaces.map(({ name, href, icon, description }) => <li key={href}>
        <Link href={href}>
          <Icon name={icon} />
          <span>{name} portal</span>
          <ArrowRight aria-hidden="true" />
          {showDescriptions && <p>{description}</p>}
        </Link>
      </li>)}
    </ul>
  </nav>;
}
