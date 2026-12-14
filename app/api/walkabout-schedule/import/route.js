import { commitWorkbook } from '@/lib/walkabout-schedule/service'
import { requireScheduleAdmin, scheduleError, workbookFromRequest } from '@/lib/walkabout-schedule/http'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request) {
  const admin = await requireScheduleAdmin()
  if (admin.error) return admin.error
  try {
    const { buffer, fileName } = await workbookFromRequest(request)
    const summary = await commitWorkbook(buffer, { fileName, importedBy: admin.email })
    return Response.json(summary)
  } catch (error) {
    return scheduleError(error)
  }
}
