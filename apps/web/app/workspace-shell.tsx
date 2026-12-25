'use client';

import { Building2, LayoutDashboard, Layers3, LogOut, Menu, ShieldCheck, Users, X } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import type { Workspace } from './transaction-api';

export type WorkspaceScreen = 'dashboard' | 'transactions' | 'investors' | 'investees';

export function Brand() {
  return <Link href="/" className="workspace-brand"><span className="brand-mark" aria-hidden="true">P</span><span>Prudent<span className="brand-secondary"> Monitoring</span></span></Link>;
}

export function WorkspaceShell({
  role, screen, email, pending, onSignOut, children,
}: {
  role?: Workspace['organization']['kind']; screen: WorkspaceScreen; email?: string;
  pending: boolean; onSignOut: () => void; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const nav = [
    { screen: 'dashboard', href: '/', label: 'Dashboard', icon: LayoutDashboard, group: 'Workspace' },
    { screen: 'transactions', href: '/transactions', label: role === 'investor' ? 'Investments' : 'Transactions', icon: Layers3, group: 'Workspace' },
    ...(role === 'staff' ? [
      { screen: 'investors', href: '/investors', label: 'Investors', icon: Users, group: 'Organizations' },
      { screen: 'investees', href: '/investees', label: 'Investees', icon: Building2, group: 'Organizations' },
    ] : []),
  ];
  const portal = role === 'staff' ? 'Prudent staff' : role === 'investor' ? 'Investor portal' : role === 'investee' ? 'Investee portal' : 'Workspace';
  const initials = (email?.split('@')[0].split(/[^a-z0-9]/i).filter(Boolean).map(word => word[0]).slice(0, 2).join('') || 'P').toUpperCase();
  return (
    <div className="workspace-shell">
      <header className="workspace-topbar">
        <button className="menu-button topbar-button" type="button" aria-controls="workspace-navigation" aria-expanded={open}
          aria-label={open ? 'Close navigation' : 'Open navigation'} onClick={() => setOpen(value => !value)}>
          {open ? <X size={19} aria-hidden="true" /> : <Menu size={19} aria-hidden="true" />}
        </button>
        <Brand />
        <span className="topbar-portal"><ShieldCheck size={15} aria-hidden="true" />{portal}</span>
        <div className="topbar-account" title={email}>
          <span className="account-avatar" aria-hidden="true">{initials}</span>
          <span className="account-email">{email}</span>
        </div>
        <button className="topbar-button" type="button" disabled={pending} onClick={onSignOut}
          aria-label={pending ? 'Signing out…' : 'Sign out'} title="Sign out">
          <LogOut size={17} aria-hidden="true" />
        </button>
      </header>
      <div className="workspace-body">
        <aside id="workspace-navigation" className={`workspace-sidebar${open ? ' is-open' : ''}`}>
          <nav aria-label="Main navigation">
            {[...new Set(nav.map(item => item.group))].map(group => (
              <div className="nav-group" key={group}>
                <p className="nav-group-label">{group}</p>
                {nav.filter(item => item.group === group).map(({ screen: item, href, label, icon: Icon }) => (
                  <Link key={item} href={href} aria-current={screen === item ? 'page' : undefined} onClick={() => setOpen(false)}>
                    <Icon size={17} aria-hidden="true" />{label}
                  </Link>
                ))}
              </div>
            ))}
          </nav>
        </aside>
        <main id="main-content" className="workspace-content">{children}</main>
      </div>
    </div>
  );
}
