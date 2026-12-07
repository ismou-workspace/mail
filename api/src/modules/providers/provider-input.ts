import type { ProviderInput } from '@ismou-workspace/app-server';
import {
  MAIL_DRAFT_PART,
  MAIL_FILE_PART,
  MAIL_MAX_MESSAGE_BYTES,
  MailDraftInputSchema,
  type ParsedMailDraft,
} from '@ismou-workspace/mail-contracts';
import { uploadTooLarge } from '@ismou-workspace/server-kit';
import { HTTPException } from 'hono/http-exception';
import type { z } from 'zod';
import type { UploadedFile } from '../messages/sending.service';

/** What a consumer sent, validated with the type package's schema: a 400 saying what is wrong. */
export function parseOrRefuse<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.output<Schema> {
  const parsed = schema.safeParse(value);
  if (parsed.success) return parsed.data;
  const message = parsed.error.issues
    .map((issue) =>
      issue.path.length ? `${issue.path.join('.')}: ${issue.message}` : issue.message,
    )
    .join('; ');
  throw new HTTPException(400, { message });
}

/** A JSON body, or a 400. */
export async function jsonOf(request: Request): Promise<unknown> {
  return request.json().catch(() => {
    throw new HTTPException(400, { message: 'Expected a JSON body.' });
  });
}

export function requireMethod(request: Request, method: string): void {
  if (request.method !== method) {
    throw new HTTPException(405, { message: `This operation takes ${method}.` });
  }
}

/** Base64 and the multipart envelope make a message's files larger on the way in. */
const UPLOAD_LIMIT = Math.ceil(MAIL_MAX_MESSAGE_BYTES * 1.1);

const TOO_LARGE = 'The message is larger than 35 MB.';

/** A draft and its new files, from a multipart body (`MAIL_DRAFT_PART`, `MAIL_FILE_PART`). */
export async function draftOf(
  form: () => Promise<FormData>,
  contentLength: number | null,
): Promise<{ draft: ParsedMailDraft; files: UploadedFile[] }> {
  if (contentLength !== null && contentLength > UPLOAD_LIMIT)
    throw uploadTooLarge(UPLOAD_LIMIT, TOO_LARGE);
  const body = await form().catch(() => {
    throw new HTTPException(400, {
      message: `Expected a form: the draft as \`${MAIL_DRAFT_PART}\`, its files as \`${MAIL_FILE_PART}\`.`,
    });
  });
  const part = body.get(MAIL_DRAFT_PART);
  const text = typeof part === 'string' ? part : part instanceof Blob ? await part.text() : null;
  if (text === null)
    throw new HTTPException(400, { message: `Expected the draft as \`${MAIL_DRAFT_PART}\`.` });
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new HTTPException(400, { message: 'The draft is not JSON.' });
  }
  const draft = parseOrRefuse(MailDraftInputSchema, json);
  const files: UploadedFile[] = [];
  let total = 0;
  for (const entry of body.getAll(MAIL_FILE_PART)) {
    if (!(entry instanceof File)) continue;
    total += entry.size;
    if (total > MAIL_MAX_MESSAGE_BYTES) throw uploadTooLarge(MAIL_MAX_MESSAGE_BYTES, TOO_LARGE);
    files.push({
      name: entry.name || 'file',
      type: entry.type,
      bytes: new Uint8Array(await entry.arrayBuffer()),
    });
  }
  return { draft, files };
}

/** The same, from a provider's input. */
export const draftOfInput = (input: ProviderInput) => draftOf(() => input.formData(), null);

export const isMultipart = (contentType: string | null) =>
  contentType?.startsWith('multipart/form-data') ?? false;
