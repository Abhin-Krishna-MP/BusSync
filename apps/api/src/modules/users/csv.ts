import { z } from 'zod';
import { emailSchema } from '@busync/contracts';
import { HttpError } from '../../utils/http.js';

const headers = ['name', 'email', 'studentNumber', 'department', 'year'];
const recordSchema = z.object({
  name: z.string().trim().min(1).max(100),
  email: emailSchema,
  studentNumber: z.string().trim().min(1).max(40),
  department: z.string().trim().max(80),
  year: z.union([z.literal('').transform(() => undefined), z.coerce.number().int().min(1).max(10)]),
});

function invalidCsv(message: string) {
  return new HttpError(400, 'INVALID_CSV', message);
}

function parseCsv(text: string) {
  const records: string[][] = [];
  let row: string[] = [];
  let field = '';
  let state: 'plain' | 'quoted' | 'closed' = 'plain';

  function finishField() {
    row.push(field);
    field = '';
    state = 'plain';
  }

  function finishRow() {
    finishField();
    if (row.some((value) => value.trim())) records.push(row);
    if (records.length > 201) throw invalidCsv('Upload at most 200 student records at a time.');
    row = [];
  }

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    if (state === 'quoted') {
      if (char === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (char === '"') state = 'closed';
      else field += char;
      continue;
    }
    if (char === ',') finishField();
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i++;
      finishRow();
    } else if (state === 'closed')
      throw invalidCsv('A quoted field is followed by an invalid character.');
    else if (char === '"' && !field) state = 'quoted';
    else if (char === '"') throw invalidCsv('CSV quotes must surround an entire field.');
    else field += char;
  }
  if (state === 'quoted') throw invalidCsv('A quoted field is incomplete.');
  finishRow();
  return records;
}

export function inspectCsv(input: string) {
  const [header, ...records] = parseCsv(input.replace(/^\uFEFF/, ''));
  if (
    !header ||
    !records.length ||
    header.length !== headers.length ||
    headers.some((name) => !header.includes(name))
  ) {
    throw invalidCsv(`Include the columns ${headers.join(', ')} and at least one student.`);
  }
  const seenEmail = new Set<string>();
  const seenNumber = new Set<string>();
  return records.map((fields, index) => {
    const row = index + 2;
    const parsed = recordSchema.safeParse(
      Object.fromEntries(header.map((key, i) => [key, fields[i]])),
    );
    if (!parsed.success || fields.length !== headers.length) {
      return { row, error: 'Invalid name, email, student number, department or year.' };
    }
    const value = parsed.data;
    if (seenEmail.has(value.email) || seenNumber.has(value.studentNumber)) {
      return { row, error: 'Duplicate email or student number in this file.' };
    }
    seenEmail.add(value.email);
    seenNumber.add(value.studentNumber);
    return { row, value };
  });
}

export function csvCell(value: string | number) {
  const text = String(value);
  // Reject control characters spreadsheet apps can strip before interpreting a formula.
  // eslint-disable-next-line no-control-regex
  const safe = /^[\s\u0000-\u001f]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text;
  return `"${safe.replaceAll('"', '""')}"`;
}
