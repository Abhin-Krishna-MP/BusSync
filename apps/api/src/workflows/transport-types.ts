import type {
  EventEnvelope,
  LocationInput,
  Principal,
  TripStatus,
  serviceInput,
  vehicleInput,
  stopInput,
  routeInput,
  scheduleInput,
  calendarInput,
  disruptionInput,
} from '@busync/contracts';
import type { ClientSession } from 'mongoose';
import type { z } from 'zod';

export interface RecordBase {
  _id: string;
  institutionId: string;
}
export type Vehicle = RecordBase & z.output<typeof vehicleInput> & { archived?: boolean };
export type Service = RecordBase & z.output<typeof serviceInput> & { archived?: boolean };
export type Stop = RecordBase & z.output<typeof stopInput>;
export type Route = RecordBase &
  Omit<z.output<typeof routeInput>, 'stops'> & {
    serviceId: string;
    published: boolean;
    stops: (z.output<typeof routeInput>['stops'][number] & {
      name: string;
      point: Stop['point'];
    })[];
  };
export type Schedule = RecordBase & z.output<typeof scheduleInput>;
export type Exception = RecordBase & z.output<typeof calendarInput>;
export type Trip = RecordBase & {
  serviceId: string;
  scheduleId: string;
  date: string;
  startAt: string;
  endAt: string;
  driverId: string;
  vehicleId: string;
  status: TripStatus;
  version: number;
  route: Route;
  overrides: { route: Route; reason: string; actorId: string; occurredAt: string }[];
  tracking?: { id: string; startedAt: string; deviceId?: string };
  stops: Record<string, { state: 'arrived' | 'skipped'; at: string }>;
};
export type Fix = RecordBase &
  LocationInput & { tripId: string; receivedAt: string; expiresAt: Date };
export type Incident = RecordBase &
  z.output<typeof disruptionInput> & {
    tripId: string;
    status: 'open' | 'acknowledged' | 'resolved';
    updatedAt: string;
  };
export interface Collections {
  vehicles: Vehicle;
  services: Service;
  stops: Stop;
  routeVersions: Route;
  schedules: Schedule;
  calendarExceptions: Exception;
  trips: Trip;
  latestLocations: Fix;
  locationSamples: Fix;
  disruptions: Incident;
  tripStopEvents: RecordBase & {
    tripId: string;
    sequence: number;
    actorId: string;
    state: string;
    reason: string;
    occurredAt: string;
  };
  outbox: RecordBase & {
    event: EventEnvelope;
    availableAt: Date;
    attempts: number;
    lease?: string;
    deliveredAt?: Date;
    expiresAt?: Date;
  };
  idempotencyKeys: RecordBase & { signature: string; trip: Trip; expiresAt: Date };
  transportLocks: RecordBase & { revision: number };
}

export interface TransportPartners {
  approvedDriver(institutionId: string, driverId: string, session: ClientSession): Promise<boolean>;
  studentServiceIds(actor: Principal): Promise<string[]>;
  studentCanView(actor: Principal, trip: Trip): Promise<boolean>;
  ensureCommunity(service: Service, session: ClientSession): Promise<void>;
  archiveCommunity(service: Service, session: ClientSession): Promise<void>;
  ensureTripManifest(trip: Trip, session: ClientSession): Promise<void>;
  finalizeTripManifest(trip: Trip, session: ClientSession): Promise<void>;
  appendAudit(
    entry: {
      actor: Principal;
      requestId: string;
      action: string;
      resourceId: string;
      reason: string;
    },
    session: ClientSession,
  ): Promise<void>;
}
