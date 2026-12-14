import { splitScheduledLocation } from '@/lib/walkabout-schedule/service'
import { requireScheduleAdmin, scheduleError } from '@/lib/walkabout-schedule/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request, { params }) {
  const admin = await requireScheduleAdmin()
  if (admin.error) return admin.error
  try {
    const body = await request.json()
    const { id } = await params
    const result = await splitScheduledLocation(id, {
      blockIds: body?.blockIds,
      sameAddress: Boolean(body?.sameAddress),
      confirm: body?.confirm === true,
      actor: admin.email,
    })
    return Response.json(result)
  } catch (error) {
    return scheduleError(error)
  }
}
