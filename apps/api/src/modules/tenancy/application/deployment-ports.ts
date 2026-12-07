import type { WorkspaceDraft } from '../domain/workspace-provisioning.js';
import type { ProvisionedWorkspace } from './workspace-ports.js';

export type DeploymentPurpose = 'ACTIVATE' | 'RECOVER';
export interface DeploymentModePort {
  isDedicated(): boolean;
}
export interface ProvisioningAuthorizer {
  authorize(presented: string | undefined): void;
}
export interface IssuedDeploymentInvite {
  id: string;
  email: string;
  purpose: DeploymentPurpose;
  expiresAt: Date;
}
export interface DeploymentActivationRepository {
  activationRequired(): Promise<boolean>;
  issue(input: {
    email: string;
    purpose: DeploymentPurpose;
    hash: string;
    expiresAt: Date;
  }): Promise<IssuedDeploymentInvite>;
  consume(input: {
    hash: string;
    userId: string;
    email: string;
    now: Date;
    draft: WorkspaceDraft | null;
  }): Promise<ProvisionedWorkspace>;
}
