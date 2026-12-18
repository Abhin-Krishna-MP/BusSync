import { LoadingState } from '../components/states';
import { Link } from 'react-router';
import { useApiHealth } from '../hooks/use-api-health';

export function Start() {
  const { status, retry } = useApiHealth();
  const label = {
    loading: 'Checking service availability',
    ready: 'Service available',
    unavailable: 'Service unavailable',
  }[status];

  return (
    <section className="start">
      <h1>
        College
        <br />
        transportation
      </h1>
      <p className="intro">Choose a portal to continue.</p>
      <nav className="portal-links" aria-label="Busync portals">
        <Link to="/student">
          Student portal <span aria-hidden="true">↗</span>
        </Link>
        <Link to="/staff">
          Staff portal <span aria-hidden="true">↗</span>
        </Link>
        <Link to="/admin">
          Admin portal <span aria-hidden="true">↗</span>
        </Link>
      </nav>
      <div className="service-state">
        <span className="service-label">
          <span className="service-dot" data-state={status} aria-hidden="true" />
          {status === 'loading' ? (
            <LoadingState message={label} />
          ) : (
            <span role="status">{label}</span>
          )}
        </span>
        {status === 'unavailable' && (
          <button type="button" onClick={retry}>
            Retry
          </button>
        )}
      </div>
    </section>
  );
}
