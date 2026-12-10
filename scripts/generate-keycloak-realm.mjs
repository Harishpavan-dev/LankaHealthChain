#!/usr/bin/env node
/** Generate disposable local-only Keycloak realm from .env. Never commit output. */
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,mkdirSync,renameSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const input=readFileSync(join(root,'.env'),'utf8');
const env={};
for(const line of input.split(/\r?\n/)){
 const match=line.match(/^([A-Z][A-Z0-9_]*)=(.*)$/);
 if(match)env[match[1]]=match[2].trim();
}
function required(name){
 const v=env[name];
 if(!v||v.startsWith('CHANGE_'))throw Error(`Configure ${name} in private .env`);
 return v;
}
const origins=[required('WEB_BASE_URL')];
if(required('CORS_ORIGINS').split(',').map(v=>v.trim()).includes(origins[0])===false)throw Error('WEB_BASE_URL must appear in CORS_ORIGINS');
for(const origin of origins){
 const u=new URL(origin);
 if(u.origin!==origin||!['http:','https:'].includes(u.protocol)||u.username||u.password)
  throw Error('CORS origin invalid for local Keycloak realm');
 if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname))
  throw Error('Disposable demo accounts may only be configured for loopback origins');
}
const realm=JSON.parse(readFileSync(join(root,'infrastructure/keycloak/realm-config/lankahealthchain-realm.json'),'utf8'));
realm.loginTheme='lankahealthchain-demo';
const browser=realm.clients.find(c=>c.clientId==='lhc-web');
if(!browser)throw Error('Missing lhc-web client');
browser.redirectUris=origins.map(origin=>`${origin}/*`);
browser.webOrigins=origins;
const provisionerId=env.KEYCLOAK_PROVISIONER_CLIENT_ID || 'lhc-provisioner';
realm.loginWithEmailAllowed=true;
realm.duplicateEmailsAllowed=false;
realm.bruteForceProtected=true;
realm.resetPasswordAllowed=true;

// Keycloak sends reset-credentials messages itself. Keep SMTP credentials in
// the generated, ignored realm import rather than exposing them to the browser.
const smtpHost=env.SMTP_HOST?.trim();
const smtpFrom=env.SMTP_FROM?.trim();
if(smtpHost && smtpFrom){
 const username=env.SMTP_USERNAME?.trim() || '';
 const password=env.SMTP_PASSWORD?.trim() || '';
 const implicitTls=env.SMTP_IMPLICIT_TLS==='true';
 const localTest=env.SMTP_LOCAL_TEST==='true';
 realm.smtpServer={host:smtpHost,port:String(env.SMTP_PORT || (implicitTls ? '465' : '25')),from:smtpFrom,
  fromDisplayName:'LankaHealthChain',ssl:implicitTls?'true':'false',starttls:localTest?'false':implicitTls?'false':'true',
  auth:username && password?'true':'false',...(username?{user:username}:{}),...(password?{password}: {})};
}
realm.clients.push({
 clientId:provisionerId,enabled:true,protocol:'openid-connect',publicClient:false,
 clientAuthenticatorType:'client-secret',secret:required('KEYCLOAK_PROVISIONER_CLIENT_SECRET'),
 serviceAccountsEnabled:true,standardFlowEnabled:false,directAccessGrantsEnabled:false,
});
realm.users.push({
 username:`service-account-${provisionerId}`,enabled:true,serviceAccountClientId:provisionerId,
 clientRoles:{'realm-management':['manage-users','view-realm']},
});
if (env.CONSENT_KEYCLOAK_CLIENT_SECRET) {
 const clientId=env.CONSENT_KEYCLOAK_CLIENT_ID || 'lhc-consent-email';
 realm.clients.push({
  clientId,enabled:true,protocol:'openid-connect',publicClient:false,clientAuthenticatorType:'client-secret',
  secret:required('CONSENT_KEYCLOAK_CLIENT_SECRET'),serviceAccountsEnabled:true,
  standardFlowEnabled:false,directAccessGrantsEnabled:false,
 });
 realm.users.push({username:`service-account-${clientId}`,enabled:true,serviceAccountClientId:clientId,
  clientRoles:{'realm-management':['view-users']}});
}
if (env.LHC_DEMO_PATIENT_EMAIL) {
 const email=env.LHC_DEMO_PATIENT_EMAIL.trim().toLowerCase();
 if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) throw Error('Invalid synthetic demo mailbox');
 realm.users.find(user=>user.username==='patient').email=email;
}
const accountVars={
 patient:'LHC_DEMO_PATIENT_PASSWORD',
 doctor:'LHC_DEMO_DOCTOR_PASSWORD',
 admin:'LHC_DEMO_ADMIN_PASSWORD',
 hospital:'LHC_DEMO_HOSPITAL_PASSWORD',
 auditor:'LHC_DEMO_AUDITOR_PASSWORD',
 researcher:'LHC_DEMO_RESEARCHER_PASSWORD',
};
const demoDetailsDir=join(root,'private','keycloak-demo-details');
mkdirSync(demoDetailsDir,{recursive:true,mode:0o700});
const passwordFragment=join(demoDetailsDir,'passwords.ftl');
const displayPasswords=env.LHC_SHOW_DEMO_PASSWORDS==='true';
if(!displayPasswords)rmSync(passwordFragment,{force:true});
for(const user of realm.users){
 const key=accountVars[user.username];if(!key)continue;
 const password=required(key);
 if(password.length<24)throw Error(`${key} is too short`);
 for(const credential of user.credentials||[]){
  if(credential.type==='password')credential.value=password;
 }
}
if (process.argv.includes('--midnight-fixtures')) {
 const patient=realm.users.find(user=>user.username==='patient');
 const doctor=realm.users.find(user=>user.username==='doctor');
 const password=required('LHC_SYNTHETIC_PASSWORD');
 if (password.length<24) throw Error('LHC_SYNTHETIC_PASSWORD is too short');
 patient.email='arun.midnight@example.invalid';
 for(const user of [patient,doctor]) user.credentials=[{type:'password',value:password,temporary:false}];
 realm.users.push({
  ...doctor,id:'22333333-3333-4333-8333-333333333333',username:'northern-doctor',
  email:'northern-doctor@example.invalid',firstName:'Kavitha',lastName:'Demo',
 },{
  ...patient,id:'11222222-2222-4222-8222-222222222222',username:'other-patient',email:'other-patient@example.invalid',
 });
}
if(displayPasswords){
 const entries=Object.entries(accountVars).map(([username,key])=>{
  // Encode each UTF-16 unit so credential values cannot become FreeMarker syntax.
  const escaped=required(key).split('').map(char=>'\\x'+char.charCodeAt(0).toString(16).padStart(4,'0')).join('');
  return `"${username}": "${escaped}"`;
 });
 const temp=join(demoDetailsDir,`.passwords-${randomUUID()}.tmp`);
 try {
  writeFileSync(temp,`<#assign demoPasswords = {${entries.join(', ')}}>\n`,{mode:0o600,flag:'wx'});
  renameSync(temp,passwordFragment);
 } finally {
  rmSync(temp,{force:true});
 }
}
const target=join(root,'private','keycloak-import');
mkdirSync(target,{recursive:true,mode:0o700});
const temporaryFile=join(target,`.realm-${randomUUID()}.tmp`);
try {
 writeFileSync(temporaryFile,JSON.stringify(realm,null,2)+'\n',{mode:0o600,flag:'wx'});
 renameSync(temporaryFile,join(target,'lankahealthchain-realm.json'));
} finally {
 rmSync(temporaryFile,{force:true});
}
console.log('Private synthetic Keycloak realm generated for one Next.js loopback frontend.');
