import {
  BadRequestException,Body,ConflictException,Controller,ForbiddenException,Get,Header,
  HttpException,InternalServerErrorException,NotFoundException,Post,Req,UnauthorizedException,
} from '@nestjs/common';
import type {AuthenticatedRequest} from '../../../auth/session.guard.js';
import {Public} from '../../../auth/public.js';
import {InvalidDeploymentActivation} from '../domain/deployment-activation.js';
import {InvalidWorkspaceProvisioning} from '../domain/workspace-provisioning.js';
import {
  ActivationAlreadyComplete,ActivationUnavailable,DeploymentActivationUseCases,DeploymentNotDedicated,
  ProvisioningDenied,RecoveryUnavailable,
} from '../application/deployment-use-cases.js';
import {WorkspaceSlugTaken} from '../application/workspace-provision-use-cases.js';

@Controller()
export class DeploymentActivationController {
  constructor(private readonly deployment:DeploymentActivationUseCases){}

  private fail(error:unknown):never {
    if (error instanceof InvalidDeploymentActivation || error instanceof InvalidWorkspaceProvisioning) {
      throw new BadRequestException(error.message);
    }
    if (error instanceof ProvisioningDenied) throw new UnauthorizedException(error.message);
    if (error instanceof DeploymentNotDedicated) throw new NotFoundException(error.message);
    if (error instanceof ActivationAlreadyComplete || error instanceof RecoveryUnavailable ||
      error instanceof WorkspaceSlugTaken) throw new ConflictException(error.message);
    if (error instanceof ActivationUnavailable) throw new ForbiddenException(error.message);
    if (error instanceof HttpException) throw error;
    throw new InternalServerErrorException('Unable to activate this installation');
  }

  @Public()
  @Get('setup-status')
  @Header('Cache-Control', 'no-store')
  async status() {
    try { return await this.deployment.status(); }
    catch (error) { return this.fail(error); }
  }

  @Public()
  @Post('deployment/invites')
  async issue(@Req() request:AuthenticatedRequest, @Body() body:unknown) {
    try {
      const issued = await this.deployment.issue(request.header('x-provisioning-key'), body);
      const origin = process.env.WEB_ORIGIN || 'http://localhost:5173';
      const root = origin.endsWith('/') ? origin.slice(0, -1) : origin;
      const {token, ...record} = issued;
      return {...record, inviteUrl: root + '/?activate=' + encodeURIComponent(token)};
    } catch (error) { return this.fail(error); }
  }

  @Post('tenant-activation')
  async activate(@Req() request:AuthenticatedRequest, @Body() body:unknown) {
    try {
      const user = request.academyUser;
      return await this.deployment.activate(user?.id || '', user?.email || '', body);
    } catch (error) { return this.fail(error); }
  }
}
