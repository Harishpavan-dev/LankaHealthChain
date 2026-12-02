import type { Metadata } from 'next';
import './globals.css';
import './icons.css';

export const metadata: Metadata = {
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'http://localhost:3001'),
  title: { default: 'LankaHealthChain', template: '%s | LankaHealthChain' },
  description: 'Explore LankaHealthChain, a consent-based health record exchange for patients and care teams across hospitals in Sri Lanka.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
