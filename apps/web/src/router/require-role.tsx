import type { Principal, UserRole } from '@busync/contracts';
import { createContext, useContext, type ReactNode } from 'react';
import { UnauthorizedState } from '../components/states';

/** Filled only by the future identity provider after verification by the API. */
export const SessionContext = createContext<Principal | null>(null);

export function RequireRole({ role, children }: { role: UserRole; children: ReactNode }) {
  const principal = useContext(SessionContext);
  if (!principal?.roles.includes(role)) {
    return <UnauthorizedState signedIn={principal !== null} />;
  }
  return children;
}
