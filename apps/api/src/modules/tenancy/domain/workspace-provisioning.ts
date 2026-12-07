import { z } from 'zod';
import { slugify } from '../../../shared/domain/slug.js';
export { slugify } from '../../../shared/domain/slug.js';

const reserved = new Set(['api','auth','admin','www','app','login','settings','billing','support']);
const workspaceFields = z.object({
  type: z.enum(['SOLO','ACADEMY']),
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().min(3).max(48).optional(),
  timezone: z.string().trim().min(3).max(64).default('America/Bogota'),
  subjects: z.array(z.string().trim().min(2).max(75)).max(8).default([]),
}).strict();
export const createWorkspaceSchema = workspaceFields.extend({
  requestId: z.uuid(),
}).strict();

export class InvalidWorkspaceProvisioning extends Error {
  constructor(){super('Invalid workspace configuration');this.name='InvalidWorkspaceProvisioning';}
}
export type WorkspaceDraft = {
  type: 'SOLO' | 'ACADEMY';
  name: string;
  slug: string;
  timezone: string;
  subjects: string[];
};
function finalize(data: z.infer<typeof workspaceFields>): WorkspaceDraft {
  const slug = slugify(data.slug || data.name);
  if (slug.length < 3 || reserved.has(slug)) throw new InvalidWorkspaceProvisioning();
  try { new Intl.DateTimeFormat('en-US', { timeZone: data.timezone }); }
  catch { throw new InvalidWorkspaceProvisioning(); }
  // Different spellings may collapse to the same URL slug; provision one Subject per slug.
  const subjects = [...new Map(data.subjects
    .map(name=>[slugify(name),name.trim()] as const).filter(([key])=>Boolean(key))).values()];
  return { type: data.type, name: data.name, slug, timezone: data.timezone, subjects };
}
export function parseWorkspaceFields(input: unknown): WorkspaceDraft {
  const result = workspaceFields.safeParse(input);
  if (!result.success) throw new InvalidWorkspaceProvisioning();
  return finalize(result.data);
}
export function parseWorkspaceInput(input: unknown) {
  const result = createWorkspaceSchema.safeParse(input);
  if (!result.success) throw new InvalidWorkspaceProvisioning();
  return { ...finalize(result.data), requestId: result.data.requestId };
}
