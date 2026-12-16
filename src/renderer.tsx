import { jsxRenderer } from 'hono/jsx-renderer'
import { Link, ViteClient } from 'vite-ssr-components/hono'

// [href, label, path prefix that marks the link as the current page]
const links = [
  ['/', 'Dashboard', '/'],
  ['/weeks/latest', 'This week', '/weeks'],
  ['/students', 'Students', '/students'],
  ['/history', 'History', '/history'],
  ['/message', 'Message', '/message'],
]

// A page can pass { nav } to mark a different link as current (an old week belongs to History).
declare module 'hono' {
  interface ContextRenderer {
    (content: string | Promise<string>, props?: { nav?: string }): Response | Promise<Response>
  }
}

export const renderer = jsxRenderer(({ children, nav }, c) => {
  const { path } = c.req
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>Progress Reports</title>
        <ViteClient />
        <Link href="/src/style.css" rel="stylesheet" />
      </head>
      <body>
        <header>
          <div class="bar">
            <a class="brand" href="/">
              Progress Reports
            </a>
            <nav>
              {links.map(([href, label, prefix]) => (
                <a
                  href={href}
                  aria-current={
                    (nav ? nav === href : prefix === '/' ? path === '/' : path.startsWith(prefix))
                      ? 'page'
                      : undefined
                  }
                >
                  {label}
                </a>
              ))}
            </nav>
          </div>
        </header>
        {children}
      </body>
    </html>
  )
})
