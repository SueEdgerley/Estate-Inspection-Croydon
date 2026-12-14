import { confirmSelectedMatches } from '@/lib/walkabout-schedule/service'
import { requireScheduleAdmin, scheduleError } from '@/lib/walkabout-schedule/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request) {
  const admin = await requireScheduleAdmin()
  if (admin.error) return admin.error
  try {
    const body = await request.json()
    const ids = Array.isArray(body?.ids) ? body.ids : []
    const result = await confirmSelectedMatches(ids, admin.email)
    return Response.json(result)
  } catch (error) {
    return scheduleError(error)
  }
}
