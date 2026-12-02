export type IconName = 'patient' | 'doctor' | 'network' | 'hospital' | 'audit' | 'research' | 'lock' | 'record' | 'check' | 'plus' | 'grid' | 'arrow' | 'chevron' | 'referral' | 'database' | 'layers';

export function Icon({ name }: { name: IconName }) {
  return <span className="line-icon" data-icon={name} aria-hidden="true" />;
}
