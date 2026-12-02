'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Menu, X } from 'lucide-react';
import { Brand } from '@/components/workspace-frame';
import { navigation } from '@/lib/landing-content';

export function LandingNavbar() {
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  function close() {
    dialog.current?.close();
  }

  return <header className="lh-header">
    <div className="lh-wrap lh-nav-inner">
      <Brand />
      <nav className="lh-main-nav" aria-label="Main navigation">
        {navigation.map(([label, target]) => <a key={target} href={target}>{label}</a>)}
      </nav>
      <Link href="/demo" className="lh-button lh-nav-demo">Explore demo</Link>
      <button ref={trigger} type="button" className="lh-menu-button" aria-label="Open navigation" aria-haspopup="dialog" onClick={() => dialog.current?.showModal()}><Menu aria-hidden="true" /></button>
    </div>
    <dialog ref={dialog} className="lh-mobile-menu" aria-labelledby="lh-menu-title" onClose={() => trigger.current?.focus()} onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div>
        <div className="lh-drawer-heading"><h2 id="lh-menu-title">Navigation</h2><button className="lh-menu-button" type="button" aria-label="Close navigation" onClick={close}><X aria-hidden="true" /></button></div>
        <nav aria-label="Mobile navigation">
          {navigation.map(([label, target]) => <a key={target} href={target} onClick={close}>{label}</a>)}
          <Link href="/demo" onClick={close}>Explore demo <ArrowUpRight aria-hidden="true" /></Link>
        </nav>
      </div>
    </dialog>
  </header>;
}
