import type { Child } from 'hono/jsx'

// Pop-ups are native <dialog>s opened and closed by invoker commands (commandfor/command),
// so they need no script. The attributes are spread because hono/jsx doesn't type them yet.
export const Open = (p: { dialog: string; class?: string; children: Child }) => (
  <button type="button" class={p.class} {...{ commandfor: p.dialog, command: 'show-modal' }}>
    {p.children}
  </button>
)

export const Close = (p: { dialog: string; children: Child }) => (
  <button type="button" {...{ commandfor: p.dialog, command: 'close' }}>
    {p.children}
  </button>
)

export const Dialog = (p: { id: string; title: string; children: Child }) => (
  <dialog id={p.id} aria-labelledby={`${p.id}-h`} {...{ closedby: 'any' }}>
    <h2 id={`${p.id}-h`}>{p.title}</h2>
    {p.children}
  </dialog>
)

// queued > 0 means the SendReports workflow is still working through the week.
export const BatchBadge = ({ status, queued }: { status: string; queued: number }) =>
  status === 'sent' ? (
    <span class="badge ok">Sent</span>
  ) : (
    <span class="badge warn">{queued > 0 ? 'Sending' : 'Not sent yet'}</span>
  )
