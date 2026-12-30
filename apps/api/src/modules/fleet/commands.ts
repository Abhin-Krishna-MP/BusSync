import type { serviceInput, vehicleInput } from '@busync/contracts';
import type { z } from 'zod';
import { newId } from '../../infrastructure/mongo/transport.js';
import { conflict, missing, type Command } from '../../workflows/transport-context.js';

export async function saveVehicle(
  ctx: Command,
  input: z.output<typeof vehicleInput> | { archived: true },
  reason: string,
  id?: string,
) {
  ctx.admin();
  const { collection, institutionId, options } = ctx;
  const vehicles = collection('vehicles');
  const key = { institutionId, _id: id ?? newId() };
  if (!id) {
    if ('archived' in input) return missing();
    const vehicle = { ...input, ...key };
    await vehicles.insertOne(vehicle, options);
    await ctx.audit('vehicle.created', key._id, reason);
    return vehicle;
  }
  if ('archived' in input || input.status === 'maintenance') {
    const busy = await collection('trips').findOne(
      { institutionId, vehicleId: id, status: { $in: ['ready', 'in_progress'] } },
      options,
    );
    if (busy) conflict('Reassign the vehicle before marking it unavailable.');
  }
  const updated = await vehicles.findOneAndUpdate(
    { ...key, archived: { $ne: true } },
    { $set: input },
    { ...options, returnDocument: 'after' },
  );
  if (!updated) return missing();
  await ctx.audit('vehicle.updated', id, reason);
  return updated;
}

export async function saveService(
  ctx: Command,
  input: z.output<typeof serviceInput> | { archived: true },
  reason: string,
  id?: string,
) {
  ctx.admin();
  const { collection, institutionId, options } = ctx;
  const services = collection('services');
  const key = { institutionId, _id: id ?? newId() };
  if (!id) {
    if ('archived' in input) return missing();
    const service = { ...input, ...key };
    await services.insertOne(service, options);
    await ctx.partners().ensureCommunity(service, options.session);
    await ctx.audit('service.created', key._id, reason);
    return service;
  }
  if (
    'archived' in input &&
    (await collection('trips').findOne(
      { institutionId, serviceId: id, status: { $nin: ['completed', 'cancelled'] } },
      options,
    ))
  )
    conflict('Close outstanding trips before archiving this service.');
  const updated = await services.findOneAndUpdate(
    { ...key, archived: { $ne: true } },
    { $set: input },
    { ...options, returnDocument: 'after' },
  );
  if (!updated) return missing();
  if (updated.archived) await ctx.partners().archiveCommunity(updated, options.session);
  await ctx.audit('service.updated', id, reason);
  return updated;
}
