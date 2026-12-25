'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { apiUrl } from '../transaction-api';
import { Brand } from '../workspace-shell';

export default function AcceptInvitation() {
  const [pending, setPending] = useState(false);
  const [complete, setComplete] = useState(false);
  const [error, setError] = useState('');

  async function activate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    const fields = new FormData(event.currentTarget);
    const password = String(fields.get('password') ?? '');
    const token = window.location.hash.slice(1);
    if (password !== fields.get('confirmation')) {
      setError('The two passwords must match.');
      return;
    }
    setPending(true);
    setError('');
    try {
      const response = await fetch(`${apiUrl}/invitations/accept`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token, password }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => null);
        throw new Error(typeof failure?.message === 'string' ? failure.message : 'Unable to activate the account.');
      }
      // Remove the used invitation from the address bar before returning to sign-in.
      window.history.replaceState(null, '', window.location.pathname);
      setComplete(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'Unable to activate the account.');
    } finally {
      setPending(false);
    }
  }

  return <main className="sign-in-page">
    <section className="panel data-panel activation-panel">
      <Brand />
      <h1>{complete ? 'Your account is ready' : 'Set your password'}</h1>
      {complete ? <Link className="button" href="/">Go to sign in</Link> : <>
        <p>Use at least 12 characters. You’ll sign in with the email address that received the invitation.</p>
        <form onSubmit={activate}>
          <label>Password<input type="password" name="password" autoComplete="new-password" minLength={12} required /></label>
          <label>Confirm password<input type="password" name="confirmation" autoComplete="new-password" minLength={12} required /></label>
          {error && <p className="notice" role="alert">{error}</p>}
          <button disabled={pending}>{pending ? 'Activating…' : 'Activate account'}</button>
        </form>
      </>}
    </section>
  </main>;
}
