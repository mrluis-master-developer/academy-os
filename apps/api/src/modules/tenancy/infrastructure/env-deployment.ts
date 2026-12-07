import { timingSafeEqual } from 'node:crypto';
import { ProvisioningDenied } from '../application/deployment-use-cases.js';
import type { DeploymentModePort, ProvisioningAuthorizer } from '../application/deployment-ports.js';
import { SelfServiceClosed } from '../application/workspace-provision-use-cases.js';
import type { SelfServiceGate } from '../application/workspace-provision-use-cases.js';

export class EnvDeploymentMode implements DeploymentModePort {
  isDedicated() {
    return process.env.DEPLOYMENT_MODE === 'dedicated';
  }
}

export class EnvProvisioningAuthorizer implements ProvisioningAuthorizer {
  authorize(presented: string | undefined): void {
    const expected = process.env.PROVISIONING_KEY;
    if (!presented || !expected || expected.length < 32 || expected.startsWith('REPLACE_')) {
      throw new ProvisioningDenied();
    }
    const left = Buffer.from(presented);
    const right = Buffer.from(expected);
    if (left.length !== right.length || !timingSafeEqual(left, right)) throw new ProvisioningDenied();
  }
}

/** Dedicated installations never accept the open workspace wizard. */
export class EnvSelfServiceGate implements SelfServiceGate {
  assertOpen() {
    if (process.env.DEPLOYMENT_MODE === 'dedicated') throw new SelfServiceClosed();
  }
}
