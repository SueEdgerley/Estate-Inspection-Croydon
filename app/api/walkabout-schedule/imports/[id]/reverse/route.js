import { requireScheduleAdmin, scheduleError } from '@/lib/walkabout-schedule/http'
import { reverseImport } from '@/lib/walkabout-schedule/service'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(_request, { params }) {
  try {
    const access = await requireScheduleAdmin()
    if (access.error) return access.error
    const { id } = await params
    const result = await reverseImport(id, { by: access.email })
    return Response.json(result)
  } catch (error) {
    return scheduleError(error)
  }
}
