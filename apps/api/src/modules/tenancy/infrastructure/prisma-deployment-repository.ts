import {prisma} from '../../../lib/prisma.js';
import {slugify} from '../../../shared/domain/slug.js';
import {
  ActivationAlreadyComplete,ActivationUnavailable,RecoveryUnavailable,
} from '../application/deployment-use-cases.js';
import type {DeploymentActivationRepository} from '../application/deployment-ports.js';
import {WorkspaceSlugTaken} from '../application/workspace-provision-use-cases.js';
import type {WorkspaceDraft} from '../domain/workspace-provisioning.js';

class ActivationRejected extends Error {
  constructor(readonly inviteId:string|null,readonly purpose:'ACTIVATE'|'RECOVER'|null){
    super('Activation rejected');
    this.name='ActivationRejected';
  }
}

const INSTALLATION_ID = 'deployment';

export class PrismaDeploymentActivationRepository implements DeploymentActivationRepository {
  async activationRequired() {
    const installation = await prisma.installation.findUnique({where:{id:INSTALLATION_ID}});
    return installation?.status !== 'ACTIVE';
  }

  async issue(input:{email:string;purpose:'ACTIVATE'|'RECOVER';hash:string;expiresAt:Date}) {
    try {
      return await prisma.$transaction(async tx => {
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'academy-os:installation'}))::text AS lock_acquired`;
        const installation = await tx.installation.findUnique({where:{id:INSTALLATION_ID}});
        if (!installation) throw new ActivationUnavailable();
        if (input.purpose === 'ACTIVATE' && installation.status !== 'UNINITIALIZED') {
          throw new ActivationAlreadyComplete();
        }
        if (input.purpose === 'RECOVER' && installation.status !== 'ACTIVE') {
          throw new RecoveryUnavailable();
        }
        const invite = await tx.deploymentInvite.create({
          data:{
            tokenHash:input.hash,email:input.email,purpose:input.purpose,expiresAt:input.expiresAt,
          },
        });
        await tx.deploymentAudit.create({
          data:{action:'ISSUED',purpose:input.purpose,inviteId:invite.id},
        });
        return {id:invite.id,email:invite.email,purpose:invite.purpose,expiresAt:invite.expiresAt};
      });
    } catch (error) {
      if (error instanceof ActivationAlreadyComplete || error instanceof RecoveryUnavailable ||
        error instanceof ActivationUnavailable) throw error;
      throw new ActivationUnavailable();
    }
  }

  async consume(input:{
    hash:string;userId:string;email:string;now:Date;draft:WorkspaceDraft|null;
  }) {
    try {
    const outcome = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${'academy-os:installation'}))::text AS lock_acquired`;
      const installation = await tx.installation.findUnique({where:{id:INSTALLATION_ID}});
      const invite = await tx.deploymentInvite.findUnique({where:{tokenHash:input.hash}});
      if (!installation || !invite || invite.consumedAt || invite.expiresAt <= input.now || invite.email !== input.email) {
        throw new ActivationRejected(invite?.id ?? null, invite?.purpose ?? null);
      }
      if (invite.purpose === 'ACTIVATE') {
        if (installation.status !== 'UNINITIALIZED' || !input.draft) {
          throw new ActivationRejected(invite.id, invite.purpose);
        }
        const draft = input.draft;
        const workspace = await tx.workspace.create({
          data:{
            name:draft.name,slug:draft.slug,type:draft.type,timezone:draft.timezone,
            members:{create:{userId:input.userId,role:'OWNER'}},
            teachers:{create:{userId:input.userId}},
            subjects:{create:draft.subjects.map(name=>({name,slug:slugify(name)}))},
          },
        });
        const activated = await tx.installation.updateMany({
          where:{id:INSTALLATION_ID,status:'UNINITIALIZED'},
          data:{status:'ACTIVE',workspaceId:workspace.id,activatedAt:input.now},
        });
        if (activated.count !== 1) throw new ActivationRejected(invite.id, invite.purpose);
        const spent = await tx.deploymentInvite.updateMany({
          where:{id:invite.id,consumedAt:null},
          data:{consumedAt:input.now,consumedByUserId:input.userId},
        });
        if (spent.count !== 1) throw new ActivationRejected(invite.id, invite.purpose);
        await tx.deploymentAudit.create({
          data:{action:'CONSUMED',purpose:'ACTIVATE',inviteId:invite.id,actorUserId:input.userId},
        });
        return {...workspace,role:'OWNER' as const};
      }
      if (installation.status !== 'ACTIVE' || !installation.workspaceId) {
        throw new ActivationRejected(invite.id, invite.purpose);
      }
      const workspace = await tx.workspace.findUnique({where:{id:installation.workspaceId}});
      if (!workspace) throw new ActivationRejected(invite.id, invite.purpose);
      const owner = await tx.workspaceMember.findFirst({
        where:{workspaceId:workspace.id,userId:input.userId,role:'OWNER'},
        select:{id:true},
      });
      if (!owner) {
        await tx.workspaceMember.create({
          data:{workspaceId:workspace.id,userId:input.userId,role:'OWNER'},
        });
      }
      await tx.teacherProfile.upsert({
        where:{workspaceId_userId:{workspaceId:workspace.id,userId:input.userId}},
        update:{},
        create:{workspaceId:workspace.id,userId:input.userId},
      });
      const spent = await tx.deploymentInvite.updateMany({
        where:{id:invite.id,consumedAt:null},
        data:{consumedAt:input.now,consumedByUserId:input.userId},
      });
      if (spent.count !== 1) throw new ActivationRejected(invite.id, invite.purpose);
      await tx.deploymentAudit.create({
        data:{action:'CONSUMED',purpose:'RECOVER',inviteId:invite.id,actorUserId:input.userId},
      });
      return {id:workspace.id,slug:workspace.slug,name:workspace.name,type:workspace.type,timezone:workspace.timezone,role:'OWNER' as const};
    });
    return outcome;
    } catch (error) {
      if (error instanceof ActivationRejected) {
        if (error.inviteId) {
          await prisma.deploymentAudit.create({
            data:{
              action:'REJECTED',purpose:error.purpose ?? undefined,inviteId:error.inviteId,actorUserId:input.userId,
            },
          });
        }
        throw new ActivationUnavailable();
      }
      if (typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        throw new WorkspaceSlugTaken();
      }
      throw error;
    }
  }
}
