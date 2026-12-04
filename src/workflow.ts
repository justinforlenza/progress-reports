import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from 'cloudflare:workers'
import { sendNext } from './email/send'

// Started by the Send button. Sends the week's queued reports one at a time, a minute apart,
// and ends when nothing is left queued (including after Stop sending empties the queue).
export class SendReports extends WorkflowEntrypoint<Env, { batchId: number }> {
  async run(event: WorkflowEvent<{ batchId: number }>, step: WorkflowStep) {
    for (let i = 0; ; i++) {
      // A finished step is never re-run on replay, so a report can't be sent twice.
      if (!(await step.do(`send ${i}`, () => sendNext(this.env, event.payload.batchId)))) return
      await step.sleep(`wait ${i}`, '1 minute')
    }
  }
}
