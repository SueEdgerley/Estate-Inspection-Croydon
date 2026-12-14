import { reviewMatch } from '@/lib/walkabout-schedule/service'
import { requireScheduleAdmin, scheduleError } from '@/lib/walkabout-schedule/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request, { params }) {
  const admin = await requireScheduleAdmin()
  if (admin.error) return admin.error
  try {
    const body = await request.json()
    const { id } = await params
    const action = body?.action === 'confirm' ? 'confirm' : 'reject'
    const result = await reviewMatch(id, action, admin.email)
    return Response.json(result)
  } catch (error) {
    return scheduleError(error)
  }
}
