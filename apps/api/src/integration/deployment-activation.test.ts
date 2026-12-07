import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {ForbiddenException} from '@nestjs/common';
import {prisma} from '../lib/prisma.js';
import type {AuthenticatedRequest} from '../auth/session.guard.js';
import {SecureInvitationToken} from '../modules/tenancy/infrastructure/secure-invitation-token.js';
import {EnvDeploymentMode,EnvProvisioningAuthorizer,EnvSelfServiceGate} from '../modules/tenancy/infrastructure/env-deployment.js';
import {PrismaDeploymentActivationRepository} from '../modules/tenancy/infrastructure/prisma-deployment-repository.js';
import {ActivationAlreadyComplete,ActivationUnavailable,DeploymentActivationUseCases,ProvisioningDenied} from '../modules/tenancy/application/deployment-use-cases.js';
import {DeploymentActivationController} from '../modules/tenancy/presentation/deployment.controller.js';
import {PrismaWorkspaceProvisionRepository} from '../modules/tenancy/infrastructure/prisma-workspace-provision-repository.js';
import {WorkspaceProvisionUseCases} from '../modules/tenancy/application/workspace-provision-use-cases.js';
import {WorkspaceController} from '../modules/tenancy/presentation/workspaces.controller.js';

const key='integration-provisioning-key-32-characters-min';
function actor(user:{id:string;email:string}):AuthenticatedRequest{
  return {academyUser:{id:user.id,email:user.email,name:'Owner'},header:()=>undefined} as unknown as AuthenticatedRequest;
}

test('PostgreSQL dedicated activation: visitors cannot claim the first academy',async()=>{
  const previousMode=process.env.DEPLOYMENT_MODE;
  const previousKey=process.env.PROVISIONING_KEY;
  const nonce=randomUUID().replaceAll('-','').slice(0,12);
  const [owner,other]=await Promise.all([
    prisma.user.create({data:{email:'activate-owner-'+nonce+'@example.invalid',name:'Owner'}}),
    prisma.user.create({data:{email:'activate-other-'+nonce+'@example.invalid',name:'Other'}}),
  ]);
  const workspaceIds:string[]=[];
  const tokens=new SecureInvitationToken();
  const cases=new DeploymentActivationUseCases(
    new PrismaDeploymentActivationRepository(),tokens,new EnvDeploymentMode(),new EnvProvisioningAuthorizer(),
  );
  const api=new DeploymentActivationController(cases);
  try{
    delete process.env.DEPLOYMENT_MODE;
    assert.deepEqual(await cases.status(),{mode:'saas',activationRequired:false});
    process.env.DEPLOYMENT_MODE='dedicated';
    process.env.PROVISIONING_KEY=key;
    await prisma.installation.update({
      where:{id:'deployment'},data:{status:'UNINITIALIZED',workspaceId:null,activatedAt:null},
    });
    assert.deepEqual(await cases.status(),{mode:'dedicated',activationRequired:true});
    await assert.rejects(()=>cases.issue('wrong-key-that-is-long-enough-for-compare',{email:owner.email}),ProvisioningDenied);
    await assert.rejects(()=>api.issue({header:()=>'nope'} as unknown as AuthenticatedRequest,{email:owner.email}));
    await assert.rejects(cases.issue(undefined,{email:owner.email}));
    await assert.rejects(()=>cases.issue(key,{email:other.email,purpose:'RECOVER'}));
    const workspaces=new WorkspaceController(new WorkspaceProvisionUseCases(
      new PrismaWorkspaceProvisionRepository(),new EnvSelfServiceGate(),
    ));
    await assert.rejects(()=>workspaces.create(actor(owner),{
      requestId:randomUUID(),type:'ACADEMY',name:'No abierta '+nonce,timezone:'America/Bogota',subjects:[],
    }),ForbiddenException);

    const issued=await api.issue({header:()=>key} as unknown as AuthenticatedRequest,{email:owner.email});
    assert.match(issued.inviteUrl,/\/\?activate=/);
    assert.equal(issued.email,owner.email);
    const plaintext=new URL(issued.inviteUrl).searchParams.get('activate')||'';
    const stored=await prisma.deploymentInvite.findUniqueOrThrow({where:{id:issued.id}});
    assert.equal(stored.tokenHash,tokens.digest(plaintext));
    assert.notEqual(stored.tokenHash,plaintext);
    assert.equal(await prisma.deploymentAudit.count({where:{inviteId:issued.id,action:'ISSUED'}}),1);

    const body={token:plaintext,type:'ACADEMY' as const,name:'Academia Dedicada '+nonce,timezone:'America/Bogota',subjects:['Física','Fisica']};
    await assert.rejects(()=>cases.activate(other.id,other.email,body),ActivationUnavailable);
    assert.equal((await prisma.deploymentInvite.findUniqueOrThrow({where:{id:issued.id}})).consumedAt,null);
    assert.equal(await prisma.deploymentAudit.count({where:{inviteId:issued.id,action:'REJECTED'}}),1);
    await prisma.deploymentInvite.update({where:{id:issued.id},data:{expiresAt:new Date(Date.now()-1000)}});
    await assert.rejects(()=>cases.activate(owner.id,owner.email,body),ActivationUnavailable);
    await prisma.deploymentInvite.update({where:{id:issued.id},data:{expiresAt:new Date(Date.now()+60_000)}});

    const second=await cases.issue(key,{email:owner.email});
    const raced=await Promise.allSettled([
      cases.activate(owner.id,owner.email,{...body,token:plaintext}),
      cases.activate(owner.id,owner.email,{...body,token:second.token,name:'Otra academia '+nonce}),
    ]);
    const won=raced.filter(result=>result.status==='fulfilled');
    assert.equal(won.length,1);
    if(won[0]?.status!=='fulfilled')throw new Error('expected one activation');
    workspaceIds.push(won[0].value.id);
    assert.equal(won[0].value.role,'OWNER');
    assert.equal(await prisma.workspace.count({where:{id:{in:workspaceIds}}}),1);
    assert.equal(await prisma.installation.findUniqueOrThrow({where:{id:'deployment'}}).then(row=>row.status),'ACTIVE');
    const members=await prisma.workspaceMember.findMany({where:{workspaceId:won[0].value.id},select:{role:true,userId:true}});
    assert.deepEqual(members,[{role:'OWNER',userId:owner.id}]);
    await assert.rejects(()=>cases.activate(owner.id,owner.email,body),ActivationUnavailable);
    await assert.rejects(()=>cases.issue(key,{email:owner.email}),ActivationAlreadyComplete);

    const recovery=await cases.issue(key,{email:other.email,purpose:'RECOVER'});
    const restored=await cases.activate(other.id,other.email,{
      token:recovery.token,type:'SOLO',name:'No crea otra',timezone:'America/Bogota',subjects:[],
    });
    assert.equal(restored.id,won[0].value.id);
    const roles=await prisma.workspaceMember.findMany({
      where:{workspaceId:restored.id},select:{userId:true,role:true},orderBy:{joinedAt:'asc'},
    });
    assert.deepEqual(roles,[
      {userId:owner.id,role:'OWNER'},
      {userId:other.id,role:'OWNER'},
    ]);
    assert.equal(await prisma.workspace.count({where:{slug:{contains:nonce}}}),1);
    await assert.rejects(()=>cases.activate(other.id,other.email,{
      token:recovery.token,type:'SOLO',name:'Repetida',timezone:'America/Bogota',
    }),ActivationUnavailable);
    assert.equal(await cases.status().then(status=>status.activationRequired),false);
  }finally{
    if(previousMode===undefined)delete process.env.DEPLOYMENT_MODE;
    else process.env.DEPLOYMENT_MODE=previousMode;
    if(previousKey===undefined)delete process.env.PROVISIONING_KEY;
    else process.env.PROVISIONING_KEY=previousKey;
    await prisma.installation.update({
      where:{id:'deployment'},data:{status:'UNINITIALIZED',workspaceId:null,activatedAt:null},
    }).catch(()=>undefined);
    await prisma.deploymentAudit.deleteMany({where:{invite:{email:{contains:nonce}}}});
    await prisma.deploymentInvite.deleteMany({where:{email:{contains:nonce}}});
    await prisma.workspace.deleteMany({where:{id:{in:workspaceIds}}});
    await prisma.user.deleteMany({where:{id:{in:[owner.id,other.id]}}});
    await prisma.$disconnect();
  }
});
