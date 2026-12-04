// Stands in for the 'cloudflare:workers' module, which only exists inside workerd. The Cloudflare
// Vite plugin also reads WorkerEntrypoint and DurableObject from it while tests start.
export class WorkflowEntrypoint<E> {
  constructor(
    protected ctx: unknown,
    protected env: E,
  ) {}
}
export class WorkerEntrypoint {}
export class DurableObject {}
