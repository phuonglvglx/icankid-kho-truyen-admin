// Self-hosted Deno Edge Functions server for Kho Truyện ICANKid.
// Dispatches all 9 Supabase Edge Functions directly to supabase/functions/_shared/handlers.ts.
import { handleRequest, type FunctionName } from '../supabase/functions/_shared/handlers.ts'
import { buildDeps } from '../supabase/functions/_shared/runtime.ts'

const ALLOWED_FUNCTIONS = new Set<FunctionName>([
  'create-child-session',
  'validate-child-session',
  'revoke-child-session',
  'child-list-stories',
  'child-get-story',
  'issue-story-image-url',
  'admin-create-group',
  'admin-reset-group-code',
  'admin-get-group-code',
])

const deps = buildDeps()
const port = Number(Deno.env.get('PORT') ?? '9000')

console.info(`[functions] starting Kho Truyện Edge Functions server on :${port}`)

Deno.serve({ port, hostname: '0.0.0.0' }, async (req: Request) => {
  const { pathname } = new URL(req.url)

  if (pathname === '/health' || pathname === '/_health') {
    return new Response(JSON.stringify({ status: 'ok' }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  const trimmed = pathname.replace(/^\/+|\/+$/g, '')
  const fnName = trimmed.split('/')[0] as FunctionName

  if (!ALLOWED_FUNCTIONS.has(fnName)) {
    return new Response(JSON.stringify({ error: 'function_not_found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' },
    })
  }

  return await handleRequest(fnName, req, deps)
})
