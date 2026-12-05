/** Operator-only import AFTER Cardano Preprod confirmation.
 * Usage (workspace root): pnpm exec tsx contracts/cardano/scripts/register-confirmed-anchor.ts \
 *   /private/batch/private-inclusion-proofs.json TX_HASH
 */
import 'dotenv/config';
import { readFileSync } from 'node:fs';
import { createPrismaClient } from '../../../backend/packages/database/src/client';
import { preprodClient, preprodConfig, readPreprodAnchor } from '../../../backend/packages/shared/src/cardano-verification';
import { validateCompleteMerkleManifest, type InclusionProof } from '../../../backend/packages/shared/src/merkle';
const [manifestFile,rawHash]=process.argv.slice(2);
const txHash = rawHash?.toLowerCase();
const provider = preprodConfig().provider;
if (!manifestFile || !/^[a-f0-9]{64}$/.test(txHash||'') || !provider)
 throw new Error('Usage: register-confirmed-anchor.ts <private-batch-manifest.json> <confirmed-preprod-tx-hash> with a configured Cardano Preprod provider');
const manifest=JSON.parse(readFileSync(manifestFile,'utf8')) as {root:string;proofs:InclusionProof[]};
if(!validateCompleteMerkleManifest(manifest)) throw new Error('Incomplete, mismatched or duplicate private batch manifest');
async function run(){
 const result = await readPreprodAnchor(preprodClient(provider!), txHash!, manifest.root, manifest.proofs.length);
 if (result.status !== 'CONFIRMED') throw new Error(`Preprod anchor check returned ${result.status}`);
 const db=createPrismaClient(process.env.DATABASE_URL||'');
 try {
  const updated=await db.$transaction(async tx=>{
   await tx.cardanoBatch.upsert({where:{root:manifest.root},create:{root:manifest.root,recordCount:manifest.proofs.length},update:{}});
   const [batch] = await tx.$queryRaw<Array<{txHash:string|null;inputRef:string|null;recordCount:number}>>`
     SELECT "txHash", "inputRef", "recordCount" FROM "CardanoBatch" WHERE "root" = ${manifest.root} FOR UPDATE`;
   if (batch.recordCount !== manifest.proofs.length || (batch.txHash && batch.txHash !== txHash) || (batch.inputRef && !batch.txHash))
     throw new Error('This batch already has a different transaction or active draft');
   let count=0;
   for(const p of manifest.proofs){
    const record=await tx.medicalRecordIndex.findUnique({where:{integrityCommitment:p.commitment}});
    if(!record)throw new Error('No internal record matches a commitment');
    const existing=await tx.recordAnchor.findFirst({where:{recordIndexId:record.id,batchId:manifest.root}});
    if(existing && existing.cardanoTxHash && existing.cardanoTxHash!==txHash)
      throw new Error('This record batch is already bound to a different Cardano transaction');
    if(existing)await tx.recordAnchor.update({where:{id:existing.id},data:{cardanoTxHash:txHash,inclusionProof:p as any,status:'CONFIRMED'}});
    else await tx.recordAnchor.create({data:{recordIndexId:record.id,batchId:manifest.root,cardanoTxHash:txHash,inclusionProof:p as any,status:'CONFIRMED'}});
    await tx.medicalRecordIndex.update({where:{id:record.id},data:{anchorStatus:'CONFIRMED'}});
    count++;
   }
   const now = new Date();
   await tx.cardanoBatch.update({where:{root:manifest.root},data:{txHash,status:'CONFIRMED',checkedAt:now,
     submittedAt:now,confirmedAt:now,confirmationBlock:result.block,errorCode:null,inputRef:null,nextCheckAt:new Date(now.getTime()+3_600_000)}});
   return count;
  },{timeout:120000});
  console.log(`Recorded ${updated} confirmed Cardano Preprod anchors for tx ${txHash}`);
 }finally{await db.$disconnect();}
}
run().catch(()=>{console.error('Unable to register the confirmed Preprod batch. Verify the provider, transaction and private manifest.');process.exitCode=1;});
