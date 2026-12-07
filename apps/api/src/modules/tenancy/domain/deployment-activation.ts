import { z } from 'zod';

export const ACTIVATION_TTL_MS = 2 * 60 * 60 * 1000;
const email = z.string().trim().min(3).max(255).toLowerCase().pipe(z.email());
export const deploymentInviteInput = z.object({
  email,
  purpose: z.enum(['ACTIVATE', 'RECOVER']).default('ACTIVATE'),
}).strict();
export const tenantActivationInput = z.object({
  token: z.string().trim().min(40).max(100),
  type: z.enum(['SOLO', 'ACADEMY']).optional(),
  name: z.string().trim().min(2).max(80).optional(),
  slug: z.string().trim().min(3).max(48).optional(),
  timezone: z.string().trim().min(3).max(64).optional(),
  subjects: z.array(z.string().trim().min(2).max(75)).max(8).optional(),
}).strict();

export class InvalidDeploymentActivation extends Error {
  constructor(){super('Invalid activation request');this.name='InvalidDeploymentActivation';}
}
export function parseDeploymentInvite(raw: unknown) {
  const parsed = deploymentInviteInput.safeParse(raw);
  if (!parsed.success) throw new InvalidDeploymentActivation();
  return parsed.data;
}
export function parseTenantActivation(raw: unknown) {
  const parsed = tenantActivationInput.safeParse(raw);
  if (!parsed.success) throw new InvalidDeploymentActivation();
  return parsed.data;
}
