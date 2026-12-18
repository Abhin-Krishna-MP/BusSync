import { Link } from 'react-router';

export function LoadingState({ message = 'Loading…' }: { message?: string }) {
  return <span role="status">{message}</span>;
}

export function EmptyState({ title, message }: { title: string; message?: string }) {
  return (
    <section>
      <h2>{title}</h2>
      {message && <p>{message}</p>}
    </section>
  );
}

export function ErrorState({
  title,
  message,
  retry,
}: {
  title: string;
  message?: string;
  retry?: () => void;
}) {
  return (
    <section role="alert">
      <h1>{title}</h1>
      {message && <p>{message}</p>}
      {retry && (
        <button type="button" onClick={retry}>
          Try again
        </button>
      )}
    </section>
  );
}

export function UnauthorizedState({ signedIn = false }: { signedIn?: boolean }) {
  return (
    <section>
      <h2>{signedIn ? 'Access denied' : 'Sign-in required'}</h2>
      <p>
        {signedIn
          ? 'Your account does not have access to this portal.'
          : 'Portal sign-in will be available when accounts are enabled.'}
      </p>
      <Link to="/">Back to Busync</Link>
    </section>
  );
}
