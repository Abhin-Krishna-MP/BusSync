import { loginResultSchema, sessionSchema } from '@busync/contracts';
import { useId, useState } from 'react';
import { Link, Navigate, useLocation, useSearchParams } from 'react-router';
import { z } from 'zod';
import { Feedback, Field, useAction } from '../components/workspace';
import { json, useIdentity } from '../features/identity/session';
import { apiRequest, ApiClientError } from '../lib/api-client';
import { portal } from './require-role';

function PasswordField({ signingIn }: { signingIn: boolean }) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  return (
    <div className="field">
      <label htmlFor={id}>{signingIn ? 'Password' : 'New password'}</label>
      <div className="password-control">
        <input
          id={id}
          name="password"
          type={visible ? 'text' : 'password'}
          autoComplete={signingIn ? 'current-password' : 'new-password'}
          autoCapitalize="none"
          spellCheck={false}
          minLength={signingIn ? 1 : 12}
          maxLength={128}
          required
        />
        <button
          type="button"
          aria-controls={id}
          aria-label={visible ? 'Hide password' : 'Show password'}
          onClick={() => setVisible((shown) => !shown)}
        >
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      {!signingIn && <small>Use at least 12 characters.</small>}
    </div>
  );
}

export function Start({ mode = 'login' }: { mode?: 'login' | 'activate' | 'reset' }) {
  const { session, error, accept } = useIdentity();
  const location = useLocation();
  const [params] = useSearchParams();
  const [code] = useState(
    () => new URLSearchParams(window.location.hash.slice(1)).get('code') ?? '',
  );
  const [stage, setStage] = useState<{
    challenge: string;
    setupSecret?: string;
    setupUri?: string;
  }>();
  const [done, setDone] = useState(false);
  const action = useAction();
  const next = typeof location.state?.next === 'string' ? location.state.next : '';
  const home = session ? portal(session.principal.roles) : undefined;
  if (home && mode === 'login')
    return <Navigate to={next === home || next.startsWith(`${home}/`) ? next : home} replace />;
  const signingIn = mode === 'login';
  const title = signingIn
    ? stage
      ? 'Verify your sign-in'
      : 'Sign in'
    : mode === 'activate'
    ? 'Activate your account'
    : 'Reset your password';

  return (
    <main id="main-content" className="sign-in" tabIndex={-1}>
      <div className="auth-visual">
        <p className="auth-visual-title">
          Campus
          <br />
          transport<span aria-hidden="true">.</span>
        </p>
        <div className="auth-network" aria-hidden="true">
          <span className="network-line-subtle" />
          <span className="network-line-blue" />
          <span className="network-line-mint" />
          <span className="network-node network-node-west" />
          <span className="network-node network-node-mid" />
          <span className="network-node network-node-east" />
          <span className="network-node network-node-south" />
        </div>
      </div>
      <div className="sign-in-content">
        <div className="sign-in-form">
          <div className="auth-heading">
            <h1>{title}</h1>
            <p>
              {signingIn
                ? stage
                  ? 'Enter the six-digit code from your authenticator.'
                  : 'Use your institutional email to access your transport portal.'
                : 'Enter the one-time code shared by your institution.'}
            </p>
          </div>
          <Feedback error={action.error || error} notice={action.notice} />
          {done ? (
            <Link to="/" className="button primary">
              Go to sign in <span aria-hidden="true">→</span>
            </Link>
          ) : (
            <form
              className="stack auth-form"
              aria-busy={action.busy}
              onSubmit={(event) => {
                event.preventDefault();
                const fields = new FormData(event.currentTarget);
                void action.run(
                  async () => {
                    if (!signingIn) {
                      const password = String(fields.get('password'));
                      if (password !== fields.get('confirm'))
                        throw new ApiClientError('The passwords need to match.', 400);
                      await apiRequest(
                        mode === 'activate' ? '/auth/invitations/accept' : '/auth/password/reset',
                        z.object({ accepted: z.boolean() }),
                        json('POST', { code: String(fields.get('code')).trim(), password }),
                      );
                      setDone(true);
                      return;
                    }
                    if (stage) {
                      const result = await apiRequest(
                        '/auth/mfa',
                        sessionSchema,
                        json('POST', {
                          challenge: stage.challenge,
                          code: String(fields.get('mfa')).trim(),
                        }),
                      );
                      accept(result.data);
                      return;
                    }
                    const result = await apiRequest(
                      '/auth/login',
                      loginResultSchema,
                      json('POST', {
                        email: fields.get('email'),
                        password: fields.get('password'),
                      }),
                    );
                    if ('challenge' in result.data) setStage(result.data);
                    else accept(result.data);
                  },
                  signingIn ? undefined : 'Your password is ready. You can now sign in.',
                );
              }}
            >
              {!signingIn && (
                <Field label="One-time code">
                  <input name="code" defaultValue={code} autoComplete="off" required />
                </Field>
              )}
              {signingIn && !stage && (
                <Field label="Institutional email">
                  <input
                    name="email"
                    type="email"
                    autoComplete="username"
                    autoCapitalize="none"
                    spellCheck={false}
                    defaultValue={params.get('email') ?? ''}
                    placeholder="you@college.edu"
                    required
                  />
                </Field>
              )}
              {!stage && <PasswordField signingIn={signingIn} />}
              {!signingIn && (
                <Field label="Confirm password">
                  <input
                    name="confirm"
                    type="password"
                    autoComplete="new-password"
                    required
                    minLength={12}
                    maxLength={128}
                  />
                </Field>
              )}
              {stage?.setupSecret && (
                <div className="setup-box">
                  <strong>Set up your authenticator</strong>
                  <p>Add a time-based account in your authenticator app using this setup key.</p>
                  <code>{stage.setupSecret}</code>
                  {stage.setupUri && <a href={stage.setupUri}>Open authenticator</a>}
                </div>
              )}
              {stage && (
                <Field label="Verification code">
                  <input
                    name="mfa"
                    autoFocus
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    maxLength={6}
                    required
                  />
                </Field>
              )}
              <button type="submit" className="button primary auth-button" disabled={action.busy}>
                {action.busy
                  ? 'Please wait…'
                  : signingIn
                  ? stage
                    ? 'Verify and sign in'
                    : 'Sign in'
                  : 'Save password'}
                <span aria-hidden="true">→</span>
              </button>
            </form>
          )}
          <div className="auth-links">
            {signingIn ? (
              stage ? (
                <button className="text-button" type="button" onClick={() => setStage(undefined)}>
                  Back to sign in
                </button>
              ) : (
                <>
                  <Link to="/activate">Have an invitation?</Link>
                  <Link to="/reset">Reset password</Link>
                </>
              )
            ) : (
              <Link to="/">Back to sign in</Link>
            )}
          </div>
        </div>
      </div>
    </main>
  );
}
