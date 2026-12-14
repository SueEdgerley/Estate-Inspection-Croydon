import { NextResponse } from 'next/server'
import { getAppAdminAccess } from '@/lib/app-admin-access'
import { getCurrentUserEmail } from '@/lib/auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function requireScheduleAdmin() {
  const access = await getAppAdminAccess()
  if (!access.userId) {
    return { error: NextResponse.json({ error: 'Sign in required.' }, { status: 401 }) }
  }
  if (!access.ok) {
    return { error: NextResponse.json({ error: 'You do not have permission to manage the walkabout schedule.' }, { status: 403 }) }
  }
  const email = await getCurrentUserEmail().catch(() => null)
  return { email: email || access.userId }
}

export function scheduleError(error) {
  const code = error?.code
  if (code === 'NO_DATABASE' || code === 'TABLES_MISSING') {
    return NextResponse.json({ error: error.message }, { status: 503 })
  }
  if (code === 'NOT_FOUND') return NextResponse.json({ error: error.message }, { status: 404 })
  if (code === 'CONFLICT') return NextResponse.json({ error: error.message }, { status: 409 })
  if (
    code === 'EVIDENCE_REQUIRED'
    || code === 'DATE_REQUIRED'
    || code === 'UNCHANGED'
    || code === 'CANCELLED'
    || code === 'REJECTED'
    || code === 'NOT_EXTERNAL'
    || code === 'NOT_INSPECTION'
    || code === 'BLOCK_REQUIRED'
    || code === 'NOT_REVERSIBLE'
    || code === 'ALREADY_REVERSED'
    || code === 'SELECTION_REQUIRED'
  ) {
    return NextResponse.json({ error: error.message }, { status: 400 })
  }
  console.error('[walkabout-schedule]', error)
  return NextResponse.json({ error: 'The walkabout schedule could not be updated.' }, { status: 500 })
}

export async function workbookFromRequest(request) {
  const form = await request.formData()
  const file = form.get('file')
  if (!file || typeof file.arrayBuffer !== 'function') {
    const error = new Error('Choose the Excel schedule file.')
    error.code = 'DATE_REQUIRED'
    throw error
  }
  return {
    buffer: Buffer.from(await file.arrayBuffer()),
    fileName: typeof file.name === 'string' && file.name ? file.name : 'schedule.xlsx',
  }
}

export function xlsxResponse(buffer, filename) {
  return new NextResponse(buffer, {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  })
}
