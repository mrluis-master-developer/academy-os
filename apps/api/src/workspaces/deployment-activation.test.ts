import test from 'node:test';
import assert from 'node:assert/strict';
import {parseDeploymentInvite,parseTenantActivation,InvalidDeploymentActivation} from '../modules/tenancy/domain/deployment-activation.js';
import {DeploymentActivationUseCases,DeploymentNotDedicated,ProvisioningDenied} from '../modules/tenancy/application/deployment-use-cases.js';
import {EnvProvisioningAuthorizer} from '../modules/tenancy/infrastructure/env-deployment.js';

test('activation invites bind a normalized email and reject extra fields',()=>{
  assert.deepEqual(parseDeploymentInvite({email:' Owner@Example.COM ',purpose:'RECOVER'}),{
    email:'owner@example.com',purpose:'RECOVER',
  });
  assert.equal(parseDeploymentInvite({email:'owner@example.com'}).purpose,'ACTIVATE');
  assert.throws(()=>parseDeploymentInvite({email:'owner@example.com',note:'secret'}),InvalidDeploymentActivation);
  assert.throws(()=>parseTenantActivation({token:'short',name:'Academia',type:'SOLO'}),InvalidDeploymentActivation);
});

test('provisioning rejects a missing, short, or different key without distinguishing them',()=>{
  const previous=process.env.PROVISIONING_KEY;
  const authorizer=new EnvProvisioningAuthorizer();
  try{
    delete process.env.PROVISIONING_KEY;
    assert.throws(()=>authorizer.authorize('x'.repeat(40)),ProvisioningDenied);
    process.env.PROVISIONING_KEY='short-key';
    assert.throws(()=>authorizer.authorize('short-key'),ProvisioningDenied);
    process.env.PROVISIONING_KEY='a'.repeat(40);
    assert.throws(()=>authorizer.authorize('b'.repeat(40)),ProvisioningDenied);
    assert.doesNotThrow(()=>authorizer.authorize('a'.repeat(40)));
  }finally{
    if(previous===undefined)delete process.env.PROVISIONING_KEY;
    else process.env.PROVISIONING_KEY=previous;
  }
});

test('saas mode does not advertise or issue dedicated activation',async()=>{
  const cases=new DeploymentActivationUseCases({
    activationRequired:async()=>{throw new Error('unexpected');},
    issue:async()=>{throw new Error('unexpected');},
    consume:async()=>{throw new Error('unexpected');},
  },{mint:()=>({token:'t',hash:'h'}),digest:()=>'h'},{isDedicated:()=>false},{authorize(){}});
  assert.deepEqual(await cases.status(),{mode:'saas',activationRequired:false});
  await assert.rejects(()=>cases.issue('key',{email:'owner@example.com'}),DeploymentNotDedicated);
});
