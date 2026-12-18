import console from 'node:console';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';

if (!['development', 'test'].includes(process.env.NODE_ENV ?? 'development')) {
  console.error('Synthetic fixtures are available only in development and testing.');
  process.exitCode = 1;
} else {
  process.stdout.write(
    readFileSync(new URL('../../tests/people/fixtures/identities.json', import.meta.url)),
  );
}
