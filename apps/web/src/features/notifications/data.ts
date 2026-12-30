import { announcementSchema, notificationSchema } from '@busync/contracts';
import { z } from 'zod';
export const noticesSchema = z.array(announcementSchema);
export const inboxSchema = z.array(notificationSchema);
