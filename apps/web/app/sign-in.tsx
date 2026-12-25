'use client';

import { ArrowRight, Eye, EyeOff, KeyRound, Mail } from 'lucide-react';
import Image from 'next/image';
import { useState, type FormEvent } from 'react';
import { Brand } from './workspace-shell';

export function SignIn({ pending, error, onSignIn }: {
  pending: boolean; error: string; onSignIn: (event: FormEvent<HTMLFormElement>) => void;
}) {
  const [visible, setVisible] = useState(false);
  return (
    <main className="sign-in-page">
      <section className="sign-in-card" aria-labelledby="sign-in-heading">
        <div className="sign-in-form-panel">
          <Brand />
          <div className="sign-in-content">
            <h1 id="sign-in-heading">Sign in</h1>
            <p>Access your Prudent Monitoring workspace.</p>
            <form onSubmit={onSignIn}>
              <label htmlFor="sign-in-email">Email</label>
              <div className="sign-in-field">
                <Mail size={17} aria-hidden="true" />
                <input id="sign-in-email" name="email" type="email" autoComplete="username" placeholder="you@organization.com" required />
              </div>
              <label htmlFor="sign-in-password">Password</label>
              <div className="sign-in-field">
                <KeyRound size={17} aria-hidden="true" />
                <input id="sign-in-password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password"
                  placeholder="Enter your password" required />
                <button className="password-toggle" type="button" onClick={() => setVisible(value => !value)}
                  aria-label={visible ? 'Hide password' : 'Show password'}>
                  {visible ? <EyeOff size={17} aria-hidden="true" /> : <Eye size={17} aria-hidden="true" />}
                </button>
              </div>
              {error && <p className="notice" role="alert">{error}</p>}
              <button className="sign-in-submit" disabled={pending}>
                {pending ? 'Signing in…' : 'Sign in'}<ArrowRight size={17} aria-hidden="true" />
              </button>
            </form>
          </div>
        </div>
        <div className="sign-in-photo">
          <Image src="/prudent-logistics-yard.webp" alt="" fill sizes="(max-width: 760px) 100vw, 50vw" />
          <div className="sign-in-photo-copy">
            <p>Know where every transaction stands.</p>
            <span>Funding, milestones, and verified reports in one workspace.</span>
          </div>
        </div>
      </section>
    </main>
  );
}
