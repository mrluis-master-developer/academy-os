import { ACTIVATION_TTL_MS, parseDeploymentInvite, parseTenantActivation } from '../domain/deployment-activation.js';
import { parseWorkspaceFields } from '../domain/workspace-provisioning.js';
import type { InvitationTokenPort } from './invitation-ports.js';
import type { DeploymentActivationRepository, DeploymentModePort, ProvisioningAuthorizer } from './deployment-ports.js';

export class DeploymentNotDedicated extends Error {
  constructor(){super('Dedicated activation is not enabled');this.name='DeploymentNotDedicated';}
}
export class ProvisioningDenied extends Error {
  constructor(){super('Provisioning key was rejected');this.name='ProvisioningDenied';}
}
export class ActivationAlreadyComplete extends Error {
  constructor(){super('This installation is already active');this.name='ActivationAlreadyComplete';}
}
export class RecoveryUnavailable extends Error {
  constructor(){super('Recovery is available after the installation is active');this.name='RecoveryUnavailable';}
}
export class ActivationUnavailable extends Error {
  constructor(){super('Activation link is invalid or no longer available');this.name='ActivationUnavailable';}
}

export class DeploymentActivationUseCases {
  constructor(
    private readonly repository: DeploymentActivationRepository,
    private readonly tokens: InvitationTokenPort,
    private readonly mode: DeploymentModePort,
    private readonly provisioning: ProvisioningAuthorizer,
  ){}

  async status() {
    if (!this.mode.isDedicated()) return { mode: 'saas' as const, activationRequired: false };
    return { mode: 'dedicated' as const, activationRequired: await this.repository.activationRequired() };
  }

  async issue(presentedKey: string | undefined, raw: unknown, now = new Date()) {
    if (!this.mode.isDedicated()) throw new DeploymentNotDedicated();
    this.provisioning.authorize(presentedKey);
    const input = parseDeploymentInvite(raw);
    const { token, hash } = this.tokens.mint();
    const issued = await this.repository.issue({
      email: input.email,
      purpose: input.purpose,
      hash,
      expiresAt: new Date(now.getTime() + ACTIVATION_TTL_MS),
    });
    return { ...issued, token };
  }

  async activate(userId: string, email: string, raw: unknown, now = new Date()) {
    if (!userId || !email) throw new ActivationUnavailable();
    if (!this.mode.isDedicated()) throw new DeploymentNotDedicated();
    const input = parseTenantActivation(raw);
    const draft = input.name && input.type
      ? parseWorkspaceFields({
        type: input.type,
        name: input.name,
        slug: input.slug,
        timezone: input.timezone || 'America/Bogota',
        subjects: input.subjects || [],
      })
      : null;
    return this.repository.consume({
      hash: this.tokens.digest(input.token),
      userId,
      email: email.trim().toLowerCase(),
      now,
      draft,
    });
  }
}
