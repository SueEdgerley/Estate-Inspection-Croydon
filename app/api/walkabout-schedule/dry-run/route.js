import { previewWorkbook } from '@/lib/walkabout-schedule/service'
import { requireScheduleAdmin, scheduleError, workbookFromRequest } from '@/lib/walkabout-schedule/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request) {
  const admin = await requireScheduleAdmin()
  if (admin.error) return admin.error
  try {
    const { buffer } = await workbookFromRequest(request)
    return Response.json(await previewWorkbook(buffer))
  } catch (error) {
    return scheduleError(error)
  }
}
