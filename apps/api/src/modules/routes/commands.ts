import { routeProgress } from '@busync/geo';
import type { routeInput, stopInput } from '@busync/contracts';
import type { z } from 'zod';
import { newId } from '../../infrastructure/mongo/transport.js';
import { conflict, missing, type Command } from '../../workflows/transport-context.js';
import type { Route } from '../../workflows/transport-types.js';

export async function createStop(ctx: Command, input: z.output<typeof stopInput>, reason: string) {
  ctx.admin();
  const stop = { ...input, _id: newId(), institutionId: ctx.institutionId };
  await ctx.collection('stops').insertOne(stop, ctx.options);
  await ctx.audit('stop.created', stop._id, reason);
  return stop;
}

export async function buildRoute(
  ctx: Command,
  serviceId: string,
  input: z.output<typeof routeInput>,
): Promise<Route> {
  const { collection, institutionId, options } = ctx;
  if (
    !(await collection('services').findOne(
      { institutionId, _id: serviceId, archived: { $ne: true } },
      options,
    ))
  )
    missing();
  const records = await collection('stops')
    .find({ institutionId, _id: { $in: input.stops.map((stop) => stop.stopId) } }, options)
    .toArray();
  let previous = -1;
  const stops = input.stops.map((stop) => {
    const record = records.find(({ _id }) => _id === stop.stopId) ?? missing();
    const progress = routeProgress(input.geometry.coordinates, record.point.coordinates);
    if (progress.offset > stop.radiusMetres || progress.along <= previous)
      conflict('Route geometry must pass the stops in order within their configured radii.');
    previous = progress.along;
    return { ...stop, name: record.name, point: record.point };
  });
  return { ...input, _id: newId(), institutionId, serviceId, stops, published: false };
}

export async function draftRoute(
  ctx: Command,
  serviceId: string,
  input: z.output<typeof routeInput>,
  reason: string,
) {
  ctx.staff(serviceId);
  const route = await buildRoute(ctx, serviceId, input);
  await ctx.collection('routeVersions').insertOne(route, ctx.options);
  await ctx.audit('route.created', route._id, reason);
  return route;
}

export async function publishRoute(ctx: Command, id: string, reason: string) {
  const key = { _id: id, institutionId: ctx.institutionId };
  const routes = ctx.collection('routeVersions');
  const route = (await routes.findOne(key, ctx.options)) ?? missing();
  ctx.staff(route.serviceId);
  if (route.published) return route;
  await routes.updateOne(key, { $set: { published: true } }, ctx.options);
  await ctx.audit('route.published', id, reason);
  return { ...route, published: true };
}
