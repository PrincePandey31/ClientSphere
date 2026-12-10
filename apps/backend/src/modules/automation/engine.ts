import { prisma } from '../../config/database.js';
import { triggers, matches, maxAttempts, retryDelay } from './rules.js';

export async function discover(ruleId: string) {
  const rule = await prisma.automationRule.findUnique({where:{id:ruleId}});
  if (!rule?.enabled) return 0;
  const events = await prisma.auditLog.findMany({where:{organizationId:rule.organizationId,...triggers[rule.trigger],createdAt:{gte:rule.enabledSince},automationExecutions:{none:{ruleId}}},orderBy:[{createdAt:'asc'},{id:'asc'}],take:100,select:{id:true,createdAt:true}});
  if (!events.length) return 0;
  const result=await prisma.automationExecution.createMany({data:events.map(event=>({organizationId:rule.organizationId,ruleId,eventId:event.id,availableAt:new Date(event.createdAt.getTime()+rule.delaySeconds*1000)})),skipDuplicates:true});
  return result.count;
}

export async function execute(id:string) {
  const candidate=await prisma.automationExecution.findUnique({where:{id}});
  if (!candidate || candidate.status!=='PENDING' || candidate.availableAt>new Date()) return;
  try {
    await prisma.$transaction(async tx=>{
      const claim=await tx.automationExecution.updateMany({where:{id,status:'PENDING',attempts:candidate.attempts,availableAt:{lte:new Date()}},data:{attempts:{increment:1}}});
      if (!claim.count) return;
      const run=await tx.automationExecution.findUniqueOrThrow({where:{id},include:{rule:{include:{creator:true,organization:true}},event:true}});
      const {rule,event}=run;
      const finish=async(reason:string)=>{await tx.automationExecution.update({where:{id},data:{status:'SKIPPED',reason}});};
      if (!rule.enabled || event.createdAt<rule.enabledSince || !rule.organization.isActive || !rule.creator.isActive || rule.creator.role!=='CRM_ADMIN') return finish('RULE_OR_ADMIN_INACTIVE');
      const expected=triggers[rule.trigger];
      if (event.entityType!==expected.entityType || event.action!==expected.action || event.organizationId!==rule.organizationId) return finish('EVENT_MISMATCH');
      const where={id:event.entityId,organizationId:rule.organizationId};
      let ownerId:string, target:{leadId:string}|{opportunityId:string};
      if (event.entityType==='Lead') {
        const lead=await tx.lead.findFirst({where});
        if (!lead || !matches(lead.score,rule.minValue,!['CONVERTED','LOST'].includes(lead.status))) return finish('CONDITION_NOT_MET');
        ownerId=lead.ownerId;target={leadId:lead.id};
      } else {
        const deal=await tx.opportunity.findFirst({where,include:{stage:true}});
        if (!deal || !matches(deal.stage.probability,rule.minValue,deal.stage.kind==='OPEN')) return finish('CONDITION_NOT_MET');
        ownerId=deal.ownerId;target={opportunityId:deal.id};
      }
      const owner=await tx.user.findFirst({where:{id:ownerId,organizationId:rule.organizationId,isActive:true,role:{in:['CRM_ADMIN','SALES_MANAGER','SALES_REP']}}});
      if (!owner) return finish('OWNER_INELIGIBLE');
      const task=await tx.task.create({data:{organizationId:rule.organizationId,createdById:rule.createdById,assigneeId:owner.id,title:rule.taskTitle,dueAt:new Date(),...target}});
      await tx.auditLog.create({data:{organizationId:rule.organizationId,actorId:rule.createdById,entityType:'Task',entityId:task.id,action:'AUTOMATION_CREATE',metadata:{ruleId:rule.id,executionId:id}}});
      await tx.automationExecution.update({where:{id},data:{status:'SUCCEEDED',taskId:task.id,reason:null}});
    },{isolationLevel:'Serializable'});
  } catch {
    const attempts=candidate.attempts+1;
    await prisma.automationExecution.updateMany({where:{id,status:'PENDING',attempts:candidate.attempts},data:{attempts,status:attempts>=maxAttempts?'FAILED':'PENDING',reason:'ACTION_FAILED',availableAt:new Date(Date.now()+retryDelay(attempts))}});
  }
}
