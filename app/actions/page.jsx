'use client'

import { useState, useEffect, useMemo } from 'react'
import Link from 'next/link'
import {
  actionInspectionDate,
  buildActionDisplay,
  cleanActionDisplayText,
  displayActionStatus,
  formatActionDate,
} from '@/lib/action-display-formatter'
import { deduplicateActionRowsById } from '@/lib/deduplicate-actions'
import { filterActionsForView } from '@/lib/action-list-view-filters'
import { roleMayExportActionList } from '@/lib/action-export-access'
import { loadIssueRecipientPeople } from '@/lib/issue-recipient-people'
import { chooseFilteredActionId, chooseOpenActionId } from '@/lib/open-action-selection'

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'closed', label: 'Closed' },
]

const LIST_STATUS_FILTERS = [
  { value: 'active', label: 'Active' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
]

const SERVICE_FILTERS = [
  { value: 'all', label: 'All services' },
  { value: 'cleaning', label: 'Cleaning' },
  { value: 'grounds', label: 'Grounds Maintenance' },
]

const GROUNDS_SOURCE_FILTERS = [
  { value: 'all', label: 'All sources' },
  { value: 'estate_inspection', label: 'Estate inspections' },
  { value: 'esm', label: 'ESM reports' },
  { value: 'grounds_form', label: 'Grounds Maintenance form' },
]

function buildActionsListUrl({ inspectionId, status, q, service, queue, source }) {
  const params = new URLSearchParams()
  if (inspectionId) params.set('inspection_id', inspectionId)
  params.set('status', status || 'active')
  if (q) params.set('q', q)
  if (service && service !== 'all') params.set('service', service)
  if (queue) params.set('queue', queue)
  if (source && source !== 'all') params.set('source', source)
  params.set('include_review', '1')
  return `/api/actions?${params.toString()}`
}

function headerCount(response, name) {
  const value = Number(response.headers.get(name))
  return Number.isFinite(value) && value >= 0 ? value : 0
}

const PRIORITY_OPTIONS = ['', 'low', 'medium', 'high', 'urgent']

function notRecorded(value) {
  if (value === undefined || value === null) return 'Not recorded'
  const text = String(value).trim()
  return text || 'Not recorded'
}

function dateInputValue(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

function uniqueDisplayOptions(values) {
  const options = []
  const seen = new Set()
  values.forEach((value) => {
    const label = cleanActionDisplayText(value)
    const key = label.toLowerCase()
    if (!label || seen.has(key)) return
    seen.add(key)
    options.push(label)
  })
  return options.sort((a, b) => a.localeCompare(b))
}

export default function ActionsPage() {
  const [actions, setActions] = useState([])
  const [people, setPeople] = useState([])
  const [selectedId, setSelectedId] = useState('')
  const [form, setForm] = useState({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [downloadingActionPlan, setDownloadingActionPlan] = useState(false)
  const [exporting, setExporting] = useState(false)
  const [canExportActions, setCanExportActions] = useState(false)
  const [linkedActionId, setLinkedActionId] = useState('')
  const [linkedAction, setLinkedAction] = useState(null)
  const [linkedActionStatus, setLinkedActionStatus] = useState('idle')
  const [mustScopeToOwnRecords, setMustScopeToOwnRecords] = useState(false)
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [inspectionId, setInspectionId] = useState(null)
  const [statusFilter, setStatusFilter] = useState('active')
  const [serviceFilter, setServiceFilter] = useState('all')
  const [queueFilter, setQueueFilter] = useState('')
  const [sourceFilter, setSourceFilter] = useState('all')
  const [reviewCounts, setReviewCounts] = useState({
    needsAction: 0,
    needsReview: 0,
    evidence: 0,
    commentWork: 0,
    commentSatisfactory: 0,
    commentStill: 0,
    yesWithComment: 0,
    unconfident: 0,
  })
  const [searchInput, setSearchInput] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [statusTotal, setStatusTotal] = useState(0)
  const [filters, setFilters] = useState({
    dateFrom: '',
    dateTo: '',
    location: '',
    person: '',
  })

  // Deduplicate actions first
  const uniqueActions = useMemo(() => deduplicateActionRowsById(actions), [actions])

  const filteredActions = useMemo(
    () => filterActionsForView(uniqueActions, filters),
    [uniqueActions, filters]
  )

  const locationFilterOptions = useMemo(() => {
    return uniqueDisplayOptions(uniqueActions.flatMap((action) => {
      const display = buildActionDisplay(action)
      return [
        display.contextLocation,
        display.location,
        display.blockLocation,
        action.estate_block_name,
        action.estate_name,
        action.block_name,
        action.location,
        action.inspection_location_label,
        action.inspection_address,
        action.inspection_location,
      ]
    }))
  }, [uniqueActions])

  const personFilterOptions = useMemo(() => {
    return uniqueDisplayOptions(uniqueActions.flatMap((action) => {
      const display = buildActionDisplay(action)
      return [
        display.assignedTo,
        display.completedBy,
        display.submittedBy,
        action.assigned_to,
        action.assigned_to_email,
        action.created_by,
        action.inspection_created_by_name,
        action.inspection_completed_by_name,
        action.inspection_inspector_name,
        action.completed_by,
        action.submitted_by,
      ]
    }))
  }, [uniqueActions])

  const selectedAction =
    filteredActions.find((action) => action.id === selectedId) ||
    uniqueActions.find((action) => action.id === selectedId) ||
    (linkedAction && linkedAction.id === selectedId ? linkedAction : null)
  const selectedOutsideList = Boolean(
    selectedAction && linkedActionId && selectedId === linkedActionId && !filteredActions.some((action) => action.id === selectedId)
  )

  useEffect(() => {
    setSelectedId((current) => chooseFilteredActionId({
      selectedId: current,
      linkedActionId,
      filteredIds: filteredActions.map((action) => action.id),
    }))
  }, [filteredActions, linkedActionId])

  useEffect(() => {
    let cancelled = false
    async function loadRole() {
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' })
        const data = await res.json().catch(() => null)
        if (!cancelled) {
          setMustScopeToOwnRecords(data?.roleUi?.mustScopeToOwnRecords === true)
          setCanExportActions(roleMayExportActionList(
            data?.roleUi?.normalizedRole,
            data?.roleUi?.clerkIsAdmin === true || data?.roleUi?.isFullAdmin === true
          ))
        }
      } catch {
        if (!cancelled) setMustScopeToOwnRecords(false)
      }
    }
    loadRole()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const actionId = params.get('action_id') || ''
    if (actionId) {
      setLinkedActionId(actionId)
      setSelectedId(actionId)
    }
    setInspectionId(params.get('inspection_id') || '')
  }, [])

  useEffect(() => {
    if (!linkedActionId) {
      setLinkedAction(null)
      setLinkedActionStatus('idle')
      return
    }
    let cancelled = false
    setLinkedActionStatus('loading')
    async function loadLinkedAction() {
      try {
        const res = await fetch(`/api/actions/${encodeURIComponent(linkedActionId)}`, {
          cache: 'no-store',
          credentials: 'include',
        })
        const data = await res.json().catch(() => null)
        if (cancelled) return
        if (!res.ok || !data?.id) {
          setLinkedAction(null)
          setLinkedActionStatus('unavailable')
          return
        }
        setLinkedAction(data)
        setLinkedActionStatus('ready')
      } catch {
        if (!cancelled) {
          setLinkedAction(null)
          setLinkedActionStatus('unavailable')
        }
      }
    }
    loadLinkedAction()
    return () => {
      cancelled = true
    }
  }, [linkedActionId])

  useEffect(() => {
    const handle = window.setTimeout(() => {
      setSearchQuery(searchInput.trim())
    }, 400)
    return () => window.clearTimeout(handle)
  }, [searchInput])

  useEffect(() => {
    if (inspectionId === null) return
    const loadActions = async () => {
      try {
        const url = buildActionsListUrl({
          inspectionId,
          status: queueFilter ? 'active' : statusFilter,
          q: searchQuery,
          service: serviceFilter,
          queue: queueFilter,
          source: serviceFilter === 'grounds' ? sourceFilter : 'all',
        })
        const res = await fetch(url, { cache: 'no-store', credentials: 'include' })
        const data = await res.json().catch(() => [])
        const rows = Array.isArray(data) ? data : []
        const headerTotal = Number(res.headers.get('X-Total-Count'))
        setStatusTotal(Number.isFinite(headerTotal) && headerTotal >= 0 ? headerTotal : rows.length)
        setReviewCounts({
          needsAction: headerCount(res, 'X-Needs-Action-Count'),
          needsReview: headerCount(res, 'X-Needs-Review-Count'),
          evidence: headerCount(res, 'X-Evidence-Only-Count'),
          commentWork: headerCount(res, 'X-Cleaning-Comment-Work'),
          commentSatisfactory: headerCount(res, 'X-Cleaning-Comment-Satisfactory'),
          commentStill: headerCount(res, 'X-Cleaning-Comment-Still-Review'),
          yesWithComment: headerCount(res, 'X-Cleaning-Yes-Comment-Count'),
          unconfident: headerCount(res, 'X-Grounds-Unconfident-Count'),
        })
        const deduped = deduplicateActionRowsById(rows)
        setActions(deduped)
        setSelectedId((current) => chooseOpenActionId({
          linkedActionId,
          currentId: current,
          visibleIds: deduped.map((row) => row.id),
          wideLayout: typeof window !== 'undefined' && window.innerWidth >= 900,
        }))
      } catch (error) {
        console.error('Error loading actions:', error)
      } finally {
        setLoading(false)
      }
    }

    loadActions()
  }, [inspectionId, statusFilter, searchQuery, linkedActionId, serviceFilter, queueFilter, sourceFilter])

  useEffect(() => {
    let cancelled = false
    async function loadPeople() {
      try {
        const options = await loadIssueRecipientPeople(fetch)
        if (!cancelled) setPeople(options)
      } catch (err) {
        console.warn('Could not load people for action assignment:', err)
      }
    }
    loadPeople()
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    if (!selectedAction) {
      setForm({})
      return
    }
    setForm({
      recipient_person_id: selectedAction.recipient_person_id || '',
      status: selectedAction.status || 'open',
      priority: selectedAction.priority || '',
      due_date: dateInputValue(selectedAction.expected_completion_date || selectedAction.inspection_due_date),
      job_number: selectedAction.job_number || '',
      expected_completion_date: dateInputValue(selectedAction.expected_completion_date),
      repair_notes: selectedAction.repair_notes || '',
    })
    setError('')
    setMessage('')
  }, [selectedAction])

  const formatShortDate = (dateString) => formatActionDate(dateString)

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  const reloadActions = async (nextSelectedId = selectedId) => {
    const url = buildActionsListUrl({
      inspectionId,
      status: queueFilter ? 'active' : statusFilter,
      q: searchQuery,
      service: serviceFilter,
      queue: queueFilter,
      source: serviceFilter === 'grounds' ? sourceFilter : 'all',
    })
    const res = await fetch(url, { cache: 'no-store', credentials: 'include' })
    const data = await res.json().catch(() => [])
    const rows = Array.isArray(data) ? data : []
    const headerTotal = Number(res.headers.get('X-Total-Count'))
    setStatusTotal(Number.isFinite(headerTotal) && headerTotal >= 0 ? headerTotal : rows.length)
    setReviewCounts({
      needsAction: headerCount(res, 'X-Needs-Action-Count'),
      needsReview: headerCount(res, 'X-Needs-Review-Count'),
      evidence: headerCount(res, 'X-Evidence-Only-Count'),
      commentWork: headerCount(res, 'X-Cleaning-Comment-Work'),
      commentSatisfactory: headerCount(res, 'X-Cleaning-Comment-Satisfactory'),
      commentStill: headerCount(res, 'X-Cleaning-Comment-Still-Review'),
      yesWithComment: headerCount(res, 'X-Cleaning-Yes-Comment-Count'),
      unconfident: headerCount(res, 'X-Grounds-Unconfident-Count'),
    })
    setActions(rows)
    if (nextSelectedId && rows.some((row) => row.id === nextSelectedId)) {
      setSelectedId(nextSelectedId)
    } else {
      setSelectedId(rows[0]?.id || '')
    }
  }

  const saveAction = async () => {
    if (!selectedAction) return
    setSaving(true)
    setError('')
    setMessage('')
    try {
      const dueDate = form.due_date || form.expected_completion_date || null
      const res = await fetch(`/api/actions/${encodeURIComponent(selectedAction.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          recipient_person_id: form.recipient_person_id || null,
          status: form.status || 'open',
          priority: form.priority || null,
          job_number: form.job_number || null,
          expected_completion_date: form.expected_completion_date || dueDate,
          repair_notes: form.repair_notes || null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || data.details || 'Could not update action')
      setMessage('Action updated.')
      await reloadActions(data.id || selectedAction.id)
    } catch (err) {
      setError(err?.message || 'Could not update action')
    } finally {
      setSaving(false)
    }
  }

  const exportActionsCsv = async () => {
    setExporting(true)
    setError('')
    try {
      const params = new URLSearchParams()
      params.set('format', 'csv')
      params.set('status', queueFilter ? 'active' : statusFilter || 'active')
      if (inspectionId) params.set('inspection_id', inspectionId)
      if (searchQuery) params.set('q', searchQuery)
      if (serviceFilter !== 'all') params.set('service', serviceFilter)
      if (queueFilter) params.set('queue', queueFilter)
      if (serviceFilter === 'grounds' && sourceFilter !== 'all') params.set('source', sourceFilter)
      if (filters.dateFrom) params.set('date_from', filters.dateFrom)
      if (filters.dateTo) params.set('date_to', filters.dateTo)
      if (filters.location) params.set('location', filters.location)
      if (filters.person) params.set('person', filters.person)
      const res = await fetch(`/api/actions?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
      })
      if (!res.ok) throw new Error('Could not export issues')
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'issues-actions.csv'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch (err) {
      setError(err?.message || 'Could not export issues')
    } finally {
      setExporting(false)
    }
  }

  const downloadGroundsReport = async () => {
    setExporting(true)
    setError('')
    try {
      const params = new URLSearchParams()
      params.set('format', 'grounds_report')
      if (inspectionId) params.set('inspection_id', inspectionId)
      if (sourceFilter !== 'all') params.set('source', sourceFilter)
      if (filters.dateFrom) params.set('date_from', filters.dateFrom)
      if (filters.dateTo) params.set('date_to', filters.dateTo)
      if (filters.location) params.set('location', filters.location)
      if (filters.person) params.set('person', filters.person)
      const res = await fetch(`/api/actions?${params.toString()}`, {
        cache: 'no-store',
        credentials: 'include',
      })
      if (!res.ok) throw new Error('Could not download the Grounds Maintenance report')
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'grounds-maintenance-report.csv'
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch (err) {
      setError(err?.message || 'Could not download the Grounds Maintenance report')
    } finally {
      setExporting(false)
    }
  }

  const closeDetail = () => setSelectedId('')
  const downloadActionPlanPdf = async () => {
    if (!inspectionId) return
    setDownloadingActionPlan(true)
    setError('')
    try {
      const res = await fetch('/api/actions/action-plan-pdf', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          inspectionId,
          actionIds: filteredActions.map((action) => action.id),
        }),
      })
      if (!res.ok) {
        const text = await res.text().catch(() => '')
        throw new Error(text || 'Could not generate action plan PDF')
      }
      const blob = await res.blob()
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `action-plan.pdf`
      document.body.appendChild(link)
      link.click()
      link.remove()
      window.URL.revokeObjectURL(url)
    } catch (err) {
      setError(err?.message || 'Could not generate action plan PDF')
    } finally {
      setDownloadingActionPlan(false)
    }
  }
  const inspectionFilterAction = actions[0]
  const inspectionFilterDisplay = inspectionFilterAction ? buildActionDisplay(inspectionFilterAction) : null
  const inspectionFilterLabel = inspectionFilterAction
    ? [
        inspectionFilterDisplay.location,
        inspectionFilterDisplay.blockLocation,
        formatShortDate(actionInspectionDate(inspectionFilterAction)),
      ].filter(Boolean).join(' - ')
    : ''

  return (
    <div>
      <div style={{ marginBottom: '2rem' }}>
        <h1 style={{ margin: 0, fontSize: '2rem', fontWeight: 'bold', color: '#111827' }}>
          Issues / Actions
        </h1>
        <p style={{ margin: '0.5rem 0 0 0', color: '#6b7280' }}>
          Issues and actions raised from inspection forms
        </p>
        {mustScopeToOwnRecords ? (
          <p style={{ margin: '0.75rem 0 0 0', color: '#374151' }}>
            You can only see issues from your own inspections or assigned to you.
          </p>
        ) : null}
      </div>

      {inspectionId ? (
        <div style={filterBannerStyle}>
          <div>
            <strong>Showing issues for inspection:</strong> {inspectionFilterLabel || 'Selected inspection'}
          </div>
          <div style={filterActionsStyle}>
            <button
              type="button"
              onClick={downloadActionPlanPdf}
              disabled={downloadingActionPlan}
              style={{
                ...downloadPdfButtonStyle,
                opacity: downloadingActionPlan ? 0.72 : 1,
                cursor: downloadingActionPlan ? 'wait' : 'pointer',
              }}
            >
              {downloadingActionPlan ? 'Preparing PDF...' : 'Download Action Plan PDF'}
            </button>
            <Link href="/actions" style={clearFilterLinkStyle}>
              Clear filter
            </Link>
          </div>
        </div>
      ) : null}

      <div style={filtersWrapStyle}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', alignItems: 'center', marginBottom: '1rem' }}>
          <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 'bold', color: '#111827' }}>
            Filter Issues
          </h3>
          {canExportActions ? (
            <button
              type="button"
              onClick={exportActionsCsv}
              disabled={exporting || loading}
              style={{
                ...downloadPdfButtonStyle,
                opacity: exporting || loading ? 0.72 : 1,
                cursor: exporting || loading ? 'wait' : 'pointer',
              }}
            >
              {exporting ? 'Preparing export...' : 'Export to Excel (CSV)'}
            </button>
          ) : null}
        </div>

        <div style={statusTabRowStyle}>
          {SERVICE_FILTERS.map((option) => {
            const active = serviceFilter === option.value
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setLoading(true)
                  setServiceFilter(option.value)
                  if (option.value !== 'grounds') setSourceFilter('all')
                }}
                style={statusTabStyle(active)}
              >
                {option.label}
              </button>
            )
          })}
        </div>

        <div style={statusTabRowStyle}>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              setQueueFilter(queueFilter === 'needs_action' ? '' : 'needs_action')
            }}
            style={statusTabStyle(queueFilter === 'needs_action')}
          >
            Needs action ({reviewCounts.needsAction})
          </button>
          <button
            type="button"
            onClick={() => {
              setLoading(true)
              setQueueFilter(queueFilter === 'needs_review' ? '' : 'needs_review')
            }}
            style={statusTabStyle(queueFilter === 'needs_review')}
          >
            Needs review ({reviewCounts.needsReview})
          </button>
        </div>

        <div style={statusTabRowStyle}>
          {LIST_STATUS_FILTERS.map((option) => {
            const active = !queueFilter && statusFilter === option.value
            return (
              <button
                key={option.value}
                type="button"
                onClick={() => {
                  setLoading(true)
                  setQueueFilter('')
                  setStatusFilter(option.value)
                }}
                style={statusTabStyle(active)}
              >
                {option.label}
              </button>
            )
          })}
        </div>

        {serviceFilter === 'grounds' ? (
          <div style={statusTabRowStyle}>
            {GROUNDS_SOURCE_FILTERS.map((option) => {
              const active = sourceFilter === option.value
              return (
                <button
                  key={option.value}
                  type="button"
                  onClick={() => {
                    setLoading(true)
                    setSourceFilter(option.value)
                  }}
                  style={statusTabStyle(active)}
                >
                  {option.label}
                </button>
              )
            })}
            {canExportActions ? (
              <button type="button" onClick={downloadGroundsReport} disabled={exporting || loading} style={statusTabStyle(false)}>
                {exporting ? 'Preparing report...' : 'Download Grounds Maintenance report'}
              </button>
            ) : null}
          </div>
        ) : null}

        <p style={{ margin: '0 0 1rem', color: '#64748b', fontSize: '0.875rem' }}>
          Satisfactory photo evidence stays on the inspection and is not in Needs action or Needs review
          {reviewCounts.evidence ? ` (${reviewCounts.evidence} clear evidence-only records are still outstanding).` : '.'}
          {serviceFilter !== 'grounds' ? (
            <>
              {' '}Cleaning Yes-with-comment preview, not applied to any record: {reviewCounts.commentWork} look like work is needed, {reviewCounts.commentSatisfactory} describe satisfactory work, and {reviewCounts.commentStill} still need a person to decide
              {reviewCounts.yesWithComment ? ` (${reviewCounts.yesWithComment} comments).` : '.'}
            </>
          ) : null}
          {serviceFilter === 'grounds' && reviewCounts.unconfident
            ? ` ${reviewCounts.unconfident} historic notes mention grounds but were not classified confidently, so they are not in this queue. They are listed in the report.`
            : ''}
        </p>

        <div style={filterGroupStyle}>
          <label htmlFor="issue-search" style={filterLabelStyle}>
            Search issue number
          </label>
          <input
            id="issue-search"
            type="search"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="ISS-000123, ISS-123, or 123"
            style={{ ...filterInputStyle, marginBottom: '1rem' }}
          />
        </div>
        
        <div style={filtersGridStyle}>
          <div style={filterGroupStyle}>
            <label htmlFor="date-from" style={filterLabelStyle}>
              Inspection Date From
            </label>
            <input
              id="date-from"
              type="date"
              value={filters.dateFrom}
              onChange={(e) => setFilters(prev => ({ ...prev, dateFrom: e.target.value }))}
              style={filterInputStyle}
            />
          </div>
          
          <div style={filterGroupStyle}>
            <label htmlFor="date-to" style={filterLabelStyle}>
              Inspection Date To
            </label>
            <input
              id="date-to"
              type="date"
              value={filters.dateTo}
              onChange={(e) => setFilters(prev => ({ ...prev, dateTo: e.target.value }))}
              style={filterInputStyle}
            />
          </div>
          
          <div style={filterGroupStyle}>
            <label htmlFor="location-filter" style={filterLabelStyle}>
              Estate/Block/Location
            </label>
            <input
              id="location-filter"
              type="text"
              list="location-filter-options"
              value={filters.location}
              onChange={(e) => setFilters(prev => ({ ...prev, location: e.target.value }))}
              placeholder="Type to filter locations..."
              style={filterInputStyle}
            />
            <datalist id="location-filter-options">
              {locationFilterOptions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </div>
          
          {mustScopeToOwnRecords ? null : (
          <div style={filterGroupStyle}>
            <label htmlFor="person-filter" style={filterLabelStyle}>
              Assigned/Completed By
            </label>
            <input
              id="person-filter"
              type="text"
              list="person-filter-options"
              value={filters.person}
              onChange={(e) => setFilters(prev => ({ ...prev, person: e.target.value }))}
              placeholder="Type to filter people..."
              style={filterInputStyle}
            />
            <datalist id="person-filter-options">
              {personFilterOptions.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </div>
          )}
        </div>
        
        {(filters.dateFrom || filters.dateTo || filters.location || filters.person) && (
          <div style={activeFiltersStyle}>
            <span style={{ fontWeight: 600, color: '#374151' }}>Active filters:</span>
            {filters.dateFrom && <span style={filterTagStyle}>From: {new Date(filters.dateFrom).toLocaleDateString()}</span>}
            {filters.dateTo && <span style={filterTagStyle}>To: {new Date(filters.dateTo).toLocaleDateString()}</span>}
            {filters.location && <span style={filterTagStyle}>Location: {filters.location}</span>}
            {filters.person && <span style={filterTagStyle}>Person: {filters.person}</span>}
            <button
              type="button"
              onClick={() => setFilters({ dateFrom: '', dateTo: '', location: '', person: '' })}
              style={clearFiltersButtonStyle}
            >
              Clear all
            </button>
          </div>
        )}
        
        <p style={{ margin: '1rem 0 0', color: '#64748b', fontSize: '0.875rem' }}>
          Showing {filteredActions.length} of {statusTotal || uniqueActions.length} issues
        </p>
      </div>

      {loading ? (
        <div style={{ textAlign: 'center', padding: '3rem', color: '#6b7280' }}>
          Loading issues…
        </div>
      ) : uniqueActions.length === 0 ? (
        <div style={{
          backgroundColor: 'white',
          padding: '3rem',
          borderRadius: '0.5rem',
          boxShadow: '0 1px 3px rgba(0, 0, 0, 0.1)',
          textAlign: 'center'
        }}>
          <p style={{ fontSize: '1.125rem', color: '#6b7280' }}>
            No issues found
          </p>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 360px), 1fr))', gap: '1rem', alignItems: 'start' }}>
          <div style={{ display: 'grid', gap: '0.75rem' }}>
            {filteredActions.length === 0 ? (
              <div style={emptySearchStyle}>
                No issues match your filters.
              </div>
            ) : null}
            {filteredActions.map((a) => {
              const display = buildActionDisplay(a)
              const headline = notRecorded(display.issue || display.comment)
              const metaComment = notRecorded(display.comment || display.issue)
              const showMetaComment =
                metaComment &&
                metaComment.toLowerCase().replace(/\s+/g, ' ') !== headline.toLowerCase().replace(/\s+/g, ' ')
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedId(a.id)}
                  style={{
                    ...cardButtonStyle,
                    borderColor: selectedId === a.id ? '#2563eb' : '#e5e7eb',
                    boxShadow: selectedId === a.id ? '0 0 0 2px rgba(37,99,235,0.12)' : '0 1px 3px rgba(15, 23, 42, 0.08)',
                  }}
                >
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', flexWrap: 'wrap', alignItems: 'flex-start' }}>
                    <div>
                      <div style={cardEyebrowStyle}>
                        {display.issueReference ? `${display.issueReference} · ` : ''}
                        {notRecorded(display.inspectionTemplateName)}
                      </div>
                      <strong style={{ color: '#111827', fontSize: '1rem' }}>{notRecorded(display.contextLocation)}</strong>
                    </div>
                    <span style={statusBadgeStyle}>{display.status}</span>
                  </div>
                  <div style={inspectionContextGridStyle}>
                    <ContextItem label="Completed by" value={display.completedBy} />
                    <ContextItem label="Date raised" value={display.dateRaised} />
                    <ContextItem label="Inspection submitted" value={display.inspectionSubmitted} />
                  </div>
                  <div style={{ marginTop: '0.75rem', color: '#111827', fontSize: '0.95rem', fontWeight: 700 }}>
                    {headline}
                  </div>
                  <div style={cardMetaGridStyle}>
                    <span><strong>Section/category:</strong> {notRecorded(display.section)}</span>
                    {showMetaComment ? (
                      <span><strong>Question/comment:</strong> {metaComment}</span>
                    ) : null}
                  </div>
                  <div style={{ marginTop: '0.35rem', color: '#334155', fontSize: '0.875rem' }}>
                    Assigned: {notRecorded(display.assignedTo)} | Priority: {notRecorded(display.priority)}
                    {a.expected_completion_date ? ` | Due: ${display.targetCompletionDate}` : ''}
                    {display.jobNumber ? ` | Job: ${display.jobNumber}` : ''}
                    {a.completed_at ? ` | Completed: ${display.completionDate}` : ''}
                    {display.hasPhoto ? ' | Photo attached' : ''}
                  </div>
                </button>
              )
            })}
          </div>

          {selectedAction ? (
            <ActionDetail
              action={selectedAction}
              form={form}
              people={people}
              setField={setField}
              saveAction={saveAction}
              saving={saving}
              error={error}
              message={message}
              notice={selectedOutsideList ? 'This issue is outside the current list. The details are for the issue you opened.' : ''}
              onClose={closeDetail}
            />
          ) : linkedActionId && selectedId === linkedActionId && linkedActionStatus === 'unavailable' ? (
            <aside style={detailStyle}>
              <h2 style={{ margin: '0 0 0.5rem', color: '#111827', fontSize: '1.15rem' }}>Issue unavailable</h2>
              <p style={{ margin: 0, color: '#334155', lineHeight: 1.5 }}>
                This issue could not be opened. It may have been removed, or you do not have access to it.
              </p>
            </aside>
          ) : linkedActionId && selectedId === linkedActionId && linkedActionStatus === 'loading' ? (
            <aside style={detailStyle}>
              <p style={{ margin: 0, color: '#64748b' }}>Opening this issue…</p>
            </aside>
          ) : null}
        </div>
      )}
    </div>
  )
}

function ActionDetail({ action, form, people, setField, saveAction, saving, error, message, notice, onClose }) {
  const display = buildActionDisplay(action)
  const photos = display.photoUrls

  return (
    <aside style={detailStyle}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: '1rem', alignItems: 'flex-start' }}>
        <div>
          <p style={{ margin: '0 0 0.35rem', color: '#64748b', fontSize: '0.8rem', textTransform: 'uppercase', letterSpacing: '0.04em' }}>
            {display.issueReference || 'Action detail'}
          </p>
          <h2 style={{ margin: 0, color: '#111827', fontSize: '1.35rem' }}>
            {notRecorded(display.issue || display.comment)}
          </h2>
        </div>
        <button type="button" onClick={onClose} style={closeButtonStyle}>Close</button>
      </div>

      {notice ? <p style={linkedNoticeStyle}>{notice}</p> : null}

      <section style={sectionStyle}>
        <h3 style={sectionHeadingStyle}>Inspection context</h3>
        <DetailRow label="Form/template" value={display.inspectionTemplateName} />
        <DetailRow label="Completed by" value={display.completedBy} />
        <DetailRow label="Estate/block/location" value={display.contextLocation} />
        <DetailRow label="Date raised" value={display.dateRaised} />
        <DetailRow label="Inspection submitted" value={display.inspectionSubmitted} />
      </section>

      <section style={sectionStyle}>
        <h3 style={sectionHeadingStyle}>Issue</h3>
        {display.issueReference ? <DetailRow label="Issue number" value={display.issueReference} /> : null}
        <DetailRow label="Section/category" value={display.section} />
        <DetailRow label="Issue/question summary" value={display.issue} />
        {display.rating ? <DetailRow label="Rating" value={display.rating} /> : null}
        <DetailRow label="Comment" value={display.comment} multiline />
        <DetailRow label="Estate/block/location" value={display.contextLocation} />
        {photos.length ? (
          <div style={{ marginTop: '0.75rem' }}>
            <div style={detailLabelStyle}>Photo</div>
            <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap' }}>
              {photos.slice(0, 4).map((url) => (
                <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={url} alt="Action issue" style={photoStyle} />
                </a>
              ))}
            </div>
          </div>
        ) : (
          <DetailRow label="Photo" value={display.hasPhoto ? 'Photo attached' : ''} />
        )}
      </section>

      <section style={sectionStyle}>
        <h3 style={sectionHeadingStyle}>Tracking</h3>
        <DetailRow label="Priority" value={display.priority} />
        <DetailRow label="Status" value={display.status} />
        <DetailRow label="Completion date" value={action.completed_at ? display.completionDate : ''} />
        {action.notification_sent_at || String(action.id || '').startsWith('action_estates_') ? (
          <DetailRow label="Notification sent" value={display.notificationSent} />
        ) : null}
        <DetailRow label="Submitted by" value={display.submittedBy} />
        <DetailRow label="Assigned to" value={display.assignedTo} />
        <DetailRow label="Target completion date" value={display.targetCompletionDate} />
        {display.repairNotes ? <DetailRow label="Notes/update" value={display.repairNotes} multiline /> : null}
        {action.inspection_id ? (
          <Link href={`/inspections/${encodeURIComponent(action.inspection_id)}`} style={{ color: '#1d4ed8', fontWeight: 600 }}>
            Open inspection report
          </Link>
        ) : null}
      </section>

      <section style={sectionStyle}>
        <h3 style={sectionHeadingStyle}>Update action</h3>
        <Field label="Assigned to">
          <select value={form.recipient_person_id || ''} onChange={(e) => setField('recipient_person_id', e.target.value)} style={inputStyle}>
            <option value="">Not recorded</option>
            {people.map((person) => (
              <option key={person.value} value={person.value}>
                {person.label}
              </option>
            ))}
          </select>
        </Field>
        <div style={editGridStyle}>
          <Field label="Status">
            <select value={form.status || 'open'} onChange={(e) => setField('status', e.target.value)} style={inputStyle}>
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </Field>
          <Field label="Priority">
            <select value={form.priority || ''} onChange={(e) => setField('priority', e.target.value)} style={inputStyle}>
              {PRIORITY_OPTIONS.map((option) => (
                <option key={option || 'none'} value={option}>{option ? displayActionStatus(option) : 'Not recorded'}</option>
              ))}
            </select>
          </Field>
          <Field label="Target completion date">
            <input type="date" value={form.due_date || ''} onChange={(e) => setField('due_date', e.target.value)} style={inputStyle} />
          </Field>
          <Field label="Job number">
            <input value={form.job_number || ''} onChange={(e) => setField('job_number', e.target.value)} style={inputStyle} />
          </Field>
          <Field label="Expected completion date">
            <input type="date" value={form.expected_completion_date || ''} onChange={(e) => setField('expected_completion_date', e.target.value)} style={inputStyle} />
          </Field>
        </div>
        <Field label="Notes/update">
          <textarea value={form.repair_notes || ''} onChange={(e) => setField('repair_notes', e.target.value)} rows={5} style={textareaStyle} />
        </Field>
        {error ? <p style={{ margin: '0.75rem 0 0', color: '#b91c1c' }}>{error}</p> : null}
        {message ? <p style={{ margin: '0.75rem 0 0', color: '#166534' }}>{message}</p> : null}
        <button type="button" onClick={saveAction} disabled={saving} style={{ ...saveButtonStyle, background: saving ? '#94a3b8' : '#1d4ed8' }}>
          {saving ? 'Saving...' : 'Save action'}
        </button>
      </section>
    </aside>
  )
}

function DetailRow({ label, value, multiline = false }) {
  return (
    <div style={{ marginTop: '0.75rem' }}>
      <div style={detailLabelStyle}>{label}</div>
      <div style={{ color: '#111827', whiteSpace: multiline ? 'pre-wrap' : 'normal' }}>{notRecorded(value)}</div>
    </div>
  )
}

function ContextItem({ label, value }) {
  return (
    <div>
      <span style={contextLabelStyle}>{label}</span>
      <span style={contextValueStyle}>{notRecorded(value)}</span>
    </div>
  )
}

function Field({ label, children }) {
  return (
    <label style={{ display: 'block', marginTop: '0.75rem' }}>
      <span style={detailLabelStyle}>{label}</span>
      {children}
    </label>
  )
}

const cardButtonStyle = {
  display: 'block',
  width: '100%',
  textAlign: 'left',
  background: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: '0.75rem',
  padding: '1rem',
  cursor: 'pointer',
}

const cardMetaGridStyle = {
  display: 'grid',
  gap: '0.25rem',
  marginTop: '0.45rem',
  color: '#334155',
  fontSize: '0.875rem',
}

const cardEyebrowStyle = {
  marginBottom: '0.25rem',
  color: '#1d4ed8',
  fontSize: '0.78rem',
  fontWeight: 800,
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
}

const inspectionContextGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))',
  gap: '0.5rem',
  marginTop: '0.75rem',
  padding: '0.75rem',
  borderRadius: '0.65rem',
  background: '#f8fafc',
  border: '1px solid #e2e8f0',
}

const contextLabelStyle = {
  display: 'block',
  marginBottom: '0.15rem',
  color: '#64748b',
  fontSize: '0.72rem',
  fontWeight: 800,
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
}

const contextValueStyle = {
  display: 'block',
  color: '#0f172a',
  fontSize: '0.875rem',
  fontWeight: 600,
}

const filterBannerStyle = {
  display: 'flex',
  justifyContent: 'space-between',
  alignItems: 'center',
  gap: '1rem',
  flexWrap: 'wrap',
  marginBottom: '1rem',
  padding: '0.85rem 1rem',
  background: '#ecfdf5',
  border: '1px solid #99f6e4',
  borderRadius: '0.75rem',
  color: '#134e4a',
}

const clearFilterLinkStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  border: '1px solid #0f766e',
  borderRadius: '0.5rem',
  padding: '0.45rem 0.7rem',
  color: '#0f766e',
  background: '#fff',
  textDecoration: 'none',
  fontWeight: 700,
  fontSize: '0.875rem',
}

const filterActionsStyle = {
  display: 'flex',
  gap: '0.5rem',
  flexWrap: 'wrap',
  alignItems: 'center',
}

const downloadPdfButtonStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  border: '1px solid #0f766e',
  borderRadius: '0.5rem',
  padding: '0.45rem 0.7rem',
  color: '#fff',
  background: '#0f766e',
  fontWeight: 700,
  fontSize: '0.875rem',
}

const searchWrapStyle = {
  marginBottom: '1rem',
  background: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: '0.75rem',
  padding: '1rem',
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
}

const emptySearchStyle = {
  background: '#fff',
  border: '1px dashed #cbd5e1',
  borderRadius: '0.75rem',
  padding: '1rem',
  color: '#64748b',
}

const statusBadgeStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  borderRadius: '999px',
  padding: '0.2rem 0.6rem',
  background: '#eff6ff',
  color: '#1d4ed8',
  fontSize: '0.8rem',
  fontWeight: 700,
}

const linkedNoticeStyle = {
  margin: '0 0 0.75rem',
  color: '#1e3a8a',
  background: '#eff6ff',
  border: '1px solid #bfdbfe',
  borderRadius: '0.5rem',
  padding: '0.75rem 0.9rem',
  lineHeight: 1.45,
}

const detailStyle = {
  position: 'sticky',
  top: 88,
  maxHeight: 'calc(100vh - 110px)',
  overflowY: 'auto',
  background: '#fff',
  border: '1px solid #dbe3ef',
  borderRadius: '0.75rem',
  padding: '1rem',
  boxShadow: '0 12px 30px rgba(15, 23, 42, 0.14)',
}

const sectionStyle = {
  borderTop: '1px solid #e5e7eb',
  paddingTop: '1rem',
  marginTop: '1rem',
}

const sectionHeadingStyle = {
  margin: 0,
  color: '#111827',
  fontSize: '1rem',
}

const detailLabelStyle = {
  display: 'block',
  marginBottom: '0.25rem',
  color: '#64748b',
  fontSize: '0.78rem',
  fontWeight: 700,
  textTransform: 'uppercase',
  letterSpacing: '0.04em',
}

const inputStyle = {
  width: '100%',
  boxSizing: 'border-box',
  border: '1px solid #cbd5e1',
  borderRadius: '0.5rem',
  padding: '0.65rem',
  fontSize: '0.95rem',
  background: '#fff',
}

const textareaStyle = {
  ...inputStyle,
  fontFamily: 'inherit',
  resize: 'vertical',
}

const editGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
  gap: '0.75rem',
}

const photoStyle = {
  width: 130,
  height: 95,
  objectFit: 'cover',
  borderRadius: '0.5rem',
  border: '1px solid #cbd5e1',
}

const saveButtonStyle = {
  width: '100%',
  marginTop: '1rem',
  border: 'none',
  borderRadius: '0.5rem',
  padding: '0.8rem 1rem',
  color: '#fff',
  fontWeight: 700,
  cursor: 'pointer',
}

const closeButtonStyle = {
  border: '1px solid #cbd5e1',
  borderRadius: '0.5rem',
  background: '#fff',
  color: '#334155',
  padding: '0.45rem 0.7rem',
  fontWeight: 600,
  cursor: 'pointer',
}

const filtersWrapStyle = {
  marginBottom: '1rem',
  background: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: '0.75rem',
  padding: '1rem',
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
}

const statusTabRowStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.5rem',
  marginBottom: '1rem',
}

const statusTabStyle = (active) => ({
  border: active ? '1px solid #1d4ed8' : '1px solid #e5e7eb',
  background: active ? '#eff6ff' : '#fff',
  color: active ? '#1d4ed8' : '#374151',
  borderRadius: '999px',
  padding: '0.35rem 0.85rem',
  fontWeight: 700,
  fontSize: '0.875rem',
  cursor: 'pointer',
})

const filtersGridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))',
  gap: '1rem',
  marginBottom: '1rem',
}

const filterGroupStyle = {
  display: 'flex',
  flexDirection: 'column',
}

const filterLabelStyle = {
  display: 'block',
  fontWeight: 600,
  color: '#374151',
  marginBottom: '0.5rem',
  fontSize: '0.875rem',
}

const filterInputStyle = {
  border: '1px solid #d1d5db',
  borderRadius: '0.375rem',
  padding: '0.5rem 0.75rem',
  fontSize: '0.875rem',
  color: '#374151',
  backgroundColor: '#fff',
}

const filterSelectStyle = {
  border: '1px solid #d1d5db',
  borderRadius: '0.375rem',
  padding: '0.5rem 0.75rem',
  fontSize: '0.875rem',
  color: '#374151',
  backgroundColor: '#fff',
  cursor: 'pointer',
}

const activeFiltersStyle = {
  display: 'flex',
  flexWrap: 'wrap',
  gap: '0.5rem',
  alignItems: 'center',
  marginBottom: '0.5rem',
  padding: '0.75rem',
  backgroundColor: '#f8fafc',
  borderRadius: '0.5rem',
  border: '1px solid #e2e8f0',
}

const filterTagStyle = {
  display: 'inline-flex',
  alignItems: 'center',
  backgroundColor: '#dbeafe',
  color: '#1e40af',
  padding: '0.25rem 0.5rem',
  borderRadius: '0.25rem',
  fontSize: '0.75rem',
  fontWeight: 600,
}

const clearFiltersButtonStyle = {
  border: '1px solid #d1d5db',
  borderRadius: '0.375rem',
  backgroundColor: '#fff',
  color: '#374151',
  padding: '0.25rem 0.5rem',
  fontSize: '0.75rem',
  fontWeight: 600,
  cursor: 'pointer',
  marginLeft: 'auto',
}
