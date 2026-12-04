import { jsxRenderer } from 'hono/jsx-renderer'
import { Link, ViteClient } from 'vite-ssr-components/hono'

export const renderer = jsxRenderer(({ children }) => {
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
        <nav>
          <a href="/">Dashboard</a> <a href="/groups">Groups</a> <a href="/students">Students</a>{' '}
          <a href="/history">History</a>
        </nav>
        <main>{children}</main>
      </body>
    </html>
  )
})
