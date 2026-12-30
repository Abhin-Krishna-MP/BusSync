import type {
  JourneyPresentation,
  OperationsPresentation,
  Principal,
  TravelDirection,
  TripStatus,
} from '@busync/contracts';
import type { Transaction } from '../users/storage.js';

export interface TransportStop {
  id: string;
  name: string;
}
export interface TransportService {
  id: string;
  name: string;
  code: string;
  stops: Partial<Record<TravelDirection, TransportStop[]>>;
}

export interface TripSnapshot {
  id: string;
  institutionId: string;
  serviceId: string;
  driverId?: string;
  serviceDate: string;
  direction: TravelDirection;
  status: TripStatus;
  plannedStartAt: string;
  stopIds: string[];
  presentation?: JourneyPresentation;
}

export interface TransportQueries {
  operationsOverview?(institutionId: string): Promise<OperationsPresentation | null>;
  services(institutionId: string): Promise<TransportService[]>;
  trip(institutionId: string, tripId: string, session?: Transaction): Promise<TripSnapshot | null>;
  trips(
    institutionId: string,
    serviceId: string,
    date: string,
    direction: TravelDirection,
  ): Promise<TripSnapshot[]>;
  reportTrips?(
    institutionId: string,
    input: { from: string; to: string; serviceIds: string[]; direction?: TravelDirection },
  ): Promise<TripSnapshot[]>;
  upcoming?(principal: Principal): Promise<TripSnapshot[]>;
  driverServices?(institutionId: string, driverId: string, date: string): Promise<string[]>;
  driverPostingAllowed?(
    institutionId: string,
    driverId: string,
    serviceId: string,
  ): Promise<boolean>;
  boardingAllowed(trip: TripSnapshot, session?: Transaction): Promise<boolean>;
  validateAssignment(input: {
    institutionId: string;
    serviceId: string;
    direction: TravelDirection;
    stopId: string;
    activeFrom: string;
    activeTo?: string;
    studentId: string;
    occupied: number;
    acknowledgeCapacity: boolean;
    session: Transaction;
  }): Promise<void>;
}
