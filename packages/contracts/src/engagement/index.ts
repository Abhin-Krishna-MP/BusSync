import { z } from 'zod';

export const leaveStateSchema = z.enum(['expected', 'not_travelling']);
export const boardingStateSchema = z.enum(['unconfirmed', 'boarded', 'not_boarded']);

export type LeaveState = z.infer<typeof leaveStateSchema>;
export type BoardingState = z.infer<typeof boardingStateSchema>;
