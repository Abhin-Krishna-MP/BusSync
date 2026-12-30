import type { calendarInput, scheduleInput } from '@busync/contracts';
import type { z } from 'zod';
import { newId } from '../../infrastructure/mongo/transport.js';
import { conflict, missing, type Command } from '../../workflows/transport-context.js';
import { schedulesOverlap } from './rules.js';

export async function checkResources(ctx: Command, driverId: string, vehicleId: string) {
  const vehicle = await ctx
    .collection('vehicles')
    .findOne(
      {
        _id: vehicleId,
        institutionId: ctx.institutionId,
        archived: { $ne: true },
        status: 'available',
      },
      ctx.options,
    );
  if (!vehicle) conflict('Choose an available vehicle.');
  if (!(await ctx.partners().approvedDriver(ctx.institutionId, driverId, ctx.options.session)))
    conflict('Choose an active driver approved for transport.');
}

export async function saveSchedule(
  ctx: Command,
  input: z.output<typeof scheduleInput>,
  reason: string,
  id?: string,
) {
  ctx.staff(input.serviceId);
  const { institutionId, collection, options } = ctx;
  const schedules = collection('schedules');
  const schedule = { ...input, _id: id ?? newId(), institutionId };
  if (id) {
    const current = (await schedules.findOne({ institutionId, _id: id }, options)) ?? missing();
    if (current.serviceId !== input.serviceId || current.direction !== input.direction)
      conflict('A schedule cannot change service or direction.');
  }
  if (
    !(await collection('services').findOne(
      { institutionId, _id: input.serviceId, archived: { $ne: true } },
      options,
    ))
  )
    missing();
  await checkResources(ctx, input.driverId, input.vehicleId);
  const candidates = await schedules
    .find(
      {
        institutionId,
        _id: { $ne: schedule._id },
        $or: [{ driverId: input.driverId }, { vehicleId: input.vehicleId }],
      },
      options,
    )
    .toArray();
  if (candidates.some((other) => schedulesOverlap(schedule, other)))
    conflict('Driver or vehicle is already scheduled at that time.');
  if (id) await schedules.replaceOne({ _id: id, institutionId }, schedule, options);
  else await schedules.insertOne(schedule, options);
  await ctx.audit('schedule.saved', schedule._id, reason);
  return schedule;
}

export async function saveException(ctx: Command, input: z.output<typeof calendarInput>) {
  const { institutionId, collection, options } = ctx;
  const schedule =
    (await collection('schedules').findOne({ institutionId, _id: input.scheduleId }, options)) ??
    missing();
  ctx.staff(schedule.serviceId);
  const key = { institutionId, scheduleId: input.scheduleId, date: input.date };
  if (await collection('trips').findOne(key, options))
    conflict('A trip already exists. Apply changes to that trip.');
  const result = await collection('calendarExceptions').findOneAndUpdate(
    key,
    {
      $set: { ...input, startTime: input.startTime ?? schedule.startTime },
      $setOnInsert: { _id: newId() },
    },
    { ...options, upsert: true, returnDocument: 'after' },
  );
  await ctx.audit('calendar.exception.saved', result!._id, input.reason);
  return result;
}
