import { useState } from 'react';
import type { z } from 'zod';
import { Field } from '../../components/workspace';
import type { Direction } from './data';
import type { optionsSchema } from './data';

type Services = z.output<typeof optionsSchema>['services'];

export function Destination({
  services,
  initialDirection = 'morning',
  initialService = '',
  initialStop = '',
  fixedDirection = false,
}: {
  services: Services;
  initialDirection?: Direction;
  initialService?: string;
  initialStop?: string;
  fixedDirection?: boolean;
}) {
  const [direction, setDirection] = useState(initialDirection);
  const [serviceId, setService] = useState(initialService);
  return (
    <>
      <Field label="Direction">
        {fixedDirection ? (
          <>
            <input readOnly value={direction === 'morning' ? 'Morning' : 'Evening'} />
            <input type="hidden" name="direction" value={direction} />
          </>
        ) : (
          <select
            name="direction"
            value={direction}
            onChange={(event) => {
              setDirection(event.target.value as Direction);
              setService('');
            }}
          >
            <option value="morning">Morning</option>
            <option value="evening">Evening</option>
          </select>
        )}
      </Field>
      <Field label="Service">
        <select
          name="serviceId"
          value={serviceId}
          onChange={(event) => setService(event.target.value)}
          required
        >
          <option value="">Select a service</option>
          {services
            .filter((service) => service.stops[direction]?.length)
            .map((service) => (
              <option key={service.id} value={service.id}>
                {service.code} · {service.name}
              </option>
            ))}
        </select>
      </Field>
      <Field label="Stop">
        <select name="stopId" key={`${serviceId}:${direction}`} defaultValue={initialStop} required>
          <option value="">Select a stop</option>
          {services
            .find(({ id }) => id === serviceId)
            ?.stops[direction]?.map((stop) => (
              <option key={stop.id} value={stop.id}>
                {stop.name}
              </option>
            ))}
        </select>
      </Field>
    </>
  );
}
