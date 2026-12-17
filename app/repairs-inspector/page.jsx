'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import PhotoUploadControl from '@/app/components/questions/PhotoUploadControl'

const STATUS_OPTIONS = [
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'closed', label: 'Closed' },
]

const STATUS_FILTERS = [
  { value: 'active', label: 'Active' },
  { value: 'open', label: 'Open' },
  { value: 'in_progress', label: 'In Progress' },
  { value: 'completed', label: 'Completed' },
  { value: 'closed', label: 'Closed' },
  { value: 'all', label: 'All' },
]

function formatDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleDateString('en-GB', { timeZone: 'Europe/London' })
}

function formatUpdated(value) {
  if (!value) return 'Not recorded'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Not recorded'
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/London',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function statusLabel(value) {
  const status = normalizeStatus(value)
  return STATUS_OPTIONS.find((option) => option.value === status)?.label || 'Open'
}

function formatRaisedDate(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  }).format(date)
}

function cleanLabelText(value) {
  return String(value || '')
    .replace(/^Repairs Inspector\s*-\s*/i, '')
    .trim()
}

function shortLabelText(value, maxLength = 70) {
  const text = cleanLabelText(value).replace(/\s+/g, ' ')
  if (text.length <= maxLength) return text
  return `${text.slice(0, maxLength - 1).trim()}...`
}

function dateInputValue(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return date.toISOString().slice(0, 10)
}

function normalizeStatus(value) {
  const status = String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '_')
  return STATUS_OPTIONS.some((option) => option.value === status) ? status : 'open'
}

function parsePhotoUrls(raw) {
  if (Array.isArray(raw)) return raw.filter((url) => typeof url === 'string' && url)
  if (typeof raw === 'string' && raw.trim()) {
    try {
      return parsePhotoUrls(JSON.parse(raw))
    } catch {
      return raw.startsWith('http') ? [raw] : []
    }
  }
  return []
}

function actionLabel(action) {
  const estateBlock = cleanLabelText(action.estate_block_name || action.inspection_title) || 'Estate/block unknown'
  const location = cleanLabelText(action.location)
  const issue = shortLabelText(action.description || action.comment || action.title || 'Repair action')
  const raisedDate = formatRaisedDate(action.inspection_date || action.created_at)
  const locationPart = location && location !== estateBlock ? ` - ${location}` : ''
  const datePart = raisedDate ? ` (${raisedDate})` : ''

  return `${estateBlock}${locationPart} - ${issue}${datePart}`
}

export default function RepairsInspectorFormPage() {
  const [actions, setActions] = useState([])
  const [requestedActionId, setRequestedActionId] = useState('')
  const [inspectionId, setInspectionId] = useState('')
  const [selectedId, setSelectedId] = useState('')
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [message, setMessage] = useState('')
  const [statusFilter, setStatusFilter] = useState('active')
  const [searchInput, setSearchInput] = useState('')
  const [submittedSearch, setSubmittedSearch] = useState('')
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(25)
  const [total, setTotal] = useState(0)
  const [inProgressTotal, setInProgressTotal] = useState(0)
  const [statusTotals, setStatusTotals] = useState(null)
  const [canUpdate, setCanUpdate] = useState(false)
  const [reader, setReader] = useState(null)
  const [blocked, setBlocked] = useState(false)
  const [form, setForm] = useState({
    estate_block: '',
    location: '',
    description: '',
    job_number: '',
    expected_completion_date: '',
    status: 'open',
    repair_notes: '',
    repair_photo_url: '',
  })

  const selectedAction = useMemo(
    () => actions.find((action) => action.id === selectedId) || null,
    [actions, selectedId]
  )

  async function loadActions(next = {}) {
    const current = {
      status: statusFilter,
      q: submittedSearch,
      page,
      inspection: inspectionId,
      action: requestedActionId,
      ...next,
    }
    const params = new URLSearchParams()
    if (current.status) params.set('status', current.status)
    if (current.q) params.set('q', current.q)
    if (current.page) params.set('page', String(current.page))
    if (current.inspection) params.set('inspection', current.inspection)
    if (current.action) params.set('action', current.action)
    setLoading(true)
    setLoadError('')
    try {
      const res = await fetch(`/api/repairs-inspector/actions?${params.toString()}`, {
        credentials: 'include',
        cache: 'no-store',
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || data.details || 'Failed to load repair actions')
      if (Array.isArray(data)) {
        setActions(data)
        setTotal(data.length)
        setPage(1)
        setPageSize(data.length || 25)
        setInProgressTotal(data.filter((action) => normalizeStatus(action.status) === 'in_progress').length)
        setStatusTotals(null)
        setCanUpdate(true)
        setReader(null)
        setBlocked(false)
        return
      }
      const rows = Array.isArray(data.actions) ? data.actions : []
      const selected = data.selected && data.selected.id ? data.selected : null
      const merged = selected && !rows.some((action) => action.id === selected.id) ? [selected, ...rows] : rows
      setActions(merged)
      setTotal(Number(data.total || 0))
      setPage(Number(data.page || 1))
      setPageSize(Number(data.pageSize || 25))
      setInProgressTotal(Number(data.statusTotals?.in_progress ?? data.inProgressTotal ?? 0))
      setStatusTotals(data.statusTotals && typeof data.statusTotals === 'object' ? data.statusTotals : null)
      setCanUpdate(data.canUpdate !== false)
      setReader(data.reader || null)
      setBlocked(data.blocked === true)
      if (data.blocked) setSelectedId('')
      else if (selected) setSelectedId(selected.id)
    } catch (error) {
      setActions([])
      setLoadError(error?.message || 'Failed to load repair actions')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    const query = new URLSearchParams(window.location.search)
    const action = query.get('action') || ''
    const inspection = query.get('inspection') || ''
    setRequestedActionId(action)
    setInspectionId(inspection)
    loadActions({ action, inspection, page: 1, status: 'active', q: '' })
    // The first view uses the URL. Later filters call loadActions directly.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (blocked || !requestedActionId || actions.length === 0) return
    if (actions.some((action) => action.id === requestedActionId)) {
      setSelectedId(requestedActionId)
    }
  }, [actions, requestedActionId, blocked])

  useEffect(() => {
    if (!selectedAction) return
    const existingRepairPhoto = selectedAction.repair_photo_url || ''
    setForm({
      estate_block: selectedAction.estate_block_name || selectedAction.inspection_title || '',
      location: selectedAction.location || '',
      description: selectedAction.description || selectedAction.comment || selectedAction.title || '',
      job_number: selectedAction.job_number || '',
      expected_completion_date: dateInputValue(selectedAction.expected_completion_date),
      status: normalizeStatus(selectedAction.status),
      repair_notes: selectedAction.repair_notes || '',
      repair_photo_url: existingRepairPhoto,
    })
    setMessage('')
  }, [selectedAction])

  const existingPhotos = selectedAction ? parsePhotoUrls(selectedAction.photo_urls) : []
  const repairPhotoValue = form.repair_photo_url ? [form.repair_photo_url] : []

  const setField = (key, value) => {
    setForm((prev) => ({ ...prev, [key]: value }))
  }

  async function submit(e) {
    e.preventDefault()
    if (!selectedAction) {
      setLoadError('Select an action first')
      return
    }
    if (!form.job_number.trim()) {
      setLoadError('Job number is required')
      return
    }

    setSaving(true)
    setLoadError('')
    setMessage('')
    try {
      const res = await fetch(`/api/actions/${encodeURIComponent(selectedAction.id)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          location: form.location.trim() || null,
          description: form.description.trim() || null,
          job_number: form.job_number.trim(),
          expected_completion_date: form.expected_completion_date || null,
          status: form.status,
          repair_notes: form.repair_notes.trim() || null,
          repair_photo_url: form.repair_photo_url || null,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.details || data.error || `Request failed (${res.status})`)
      setMessage('Repair action updated successfully')
      await loadActions()
      setSelectedId(data.id || selectedAction.id)
    } catch (error) {
      setLoadError(error?.message || 'Failed to update action')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div style={{ maxWidth: 980 }}>
      <div style={{ marginBottom: '1.5rem' }}>
        {canUpdate ? (
          <div>
            <Link href="/actions" style={{ color: '#1d4ed8', textDecoration: 'none', fontSize: '0.875rem' }}>
              Back to actions
            </Link>
          </div>
        ) : null}
        {canUpdate ? (
          <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginTop: '0.75rem' }}>
            <Link href="/repairs-inspector" style={activeChoiceStyle}>
              Update Existing Repair
            </Link>
          </div>
        ) : null}
        <h1 style={{ margin: '0.75rem 0 0', fontSize: '2rem', color: '#111827' }}>
          Repairs Inspector Updates
        </h1>
        <p style={{ margin: '0.5rem 0 0', color: '#64748b' }}>
          {canUpdate
            ? 'Update existing repair actions with job details for resident repairs posters.'
            : 'You can read the status and progress notes. The Repairs team updates them.'}
        </p>
      </div>

      <section style={{ ...cardStyle, marginBottom: '1rem' }} aria-live="polite">
        <p style={{ margin: 0, fontSize: '1.35rem', fontWeight: 700, color: '#111827' }}>
          In progress: {loading ? '…' : inProgressTotal}
        </p>
        <p style={{ margin: '0.35rem 0 0', color: '#4b5563' }}>
          Each status button counts every repair you can open in that status, including repairs on later pages.
          Search does not change those totals. The line under Search counts the repairs in the list you are looking at.
        </p>
        {reader === 'caretaker' ? (
          <p style={{ margin: '0.35rem 0 0', color: '#4b5563' }}>
            Showing repairs you raised yourself. Repairs raised by another caretaker are excluded, including at the same block.
          </p>
        ) : null}
        {reader === 'housing_officer' ? (
          <p style={{ margin: '0.35rem 0 0', color: '#4b5563' }}>
            Showing repairs from inspections you submitted.
          </p>
        ) : null}
      </section>

      <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
        {STATUS_FILTERS.map((option) => {
          const active = statusFilter === option.value
          return (
            <button
              key={option.value}
              type="button"
              onClick={() => {
                setStatusFilter(option.value)
                setPage(1)
                loadActions({ status: option.value, page: 1 })
              }}
              style={{
                padding: '0.45rem 0.75rem',
                borderRadius: '999px',
                border: active ? '1px solid #1d4ed8' : '1px solid #d1d5db',
                background: active ? '#1d4ed8' : '#fff',
                color: active ? '#fff' : '#1f2937',
                fontWeight: 650,
                cursor: 'pointer',
              }}
            >
              {option.label}{statusTotals ? ` ${Number(statusTotals[option.value] || 0)}` : ''}
            </button>
          )
        })}
      </div>

      <form
        onSubmit={(event) => {
          event.preventDefault()
          setSubmittedSearch(searchInput)
          setPage(1)
          loadActions({ q: searchInput, page: 1 })
        }}
        style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', marginBottom: '1rem' }}
      >
        <label style={{ flex: '1 1 16rem' }}>
          <span style={labelStyle}>Search</span>
          <input
            type="search"
            value={searchInput}
            onChange={(event) => setSearchInput(event.target.value)}
            placeholder="Reference, location or description"
            style={inputStyle}
          />
        </label>
        <button type="submit" style={{ alignSelf: 'end', padding: '0.75rem 1rem' }}>Search</button>
      </form>

      {blocked ? (
        <p style={{ ...cardStyle, color: '#991b1b' }}>
          {reader === 'housing_officer'
            ? 'You cannot view this repair. Housing officers only see repairs linked to their own inspections.'
            : reader === 'caretaker'
              ? 'You cannot view this repair. Caretakers only see repairs they personally raised during their own inspections.'
              : 'You cannot view this repair.'}
        </p>
      ) : null}

      <p style={{ marginTop: 0, color: '#4b5563' }}>
        {loading ? 'Loading…' : `Showing ${total === 0 ? 0 : (page - 1) * pageSize + 1}–${Math.min(total, page * pageSize)} of ${total}`}
      </p>

      {!canUpdate ? (
        <div style={{ display: 'grid', gap: '0.75rem' }}>
          {actions.map((action) => {
            const open = selectedId === action.id
            return (
              <section key={action.id} style={cardStyle}>
                <button
                  type="button"
                  onClick={() => setSelectedId(open ? '' : action.id)}
                  style={{ background: 'none', border: 0, padding: 0, textAlign: 'left', cursor: 'pointer', width: '100%' }}
                >
                  <strong>{actionLabel(action)}</strong>
                  <div style={{ color: '#374151', marginTop: 4 }}>{statusLabel(action.status)}</div>
                </button>
                {open ? (
                  <div style={{ marginTop: '0.75rem', display: 'grid', gap: '0.35rem' }}>
                    <div><strong>Status:</strong> {statusLabel(action.status)}</div>
                    <div><strong>Latest progress note:</strong> {action.repair_notes || 'No progress note yet.'}</div>
                    <div><strong>Last updated:</strong> {formatUpdated(action.repair_updated_at || action.updated_at)}</div>
                  </div>
                ) : null}
              </section>
            )
          })}
          {!loading && actions.length === 0 ? <p style={{ color: '#64748b' }}>No repair actions available.</p> : null}
          {loadError ? <p style={{ color: '#b91c1c', margin: 0 }}>{loadError}</p> : null}
        </div>
      ) : null}

      {total > pageSize ? (
        <div style={{ display: 'flex', gap: '0.5rem', margin: '0.75rem 0 1rem' }}>
          <button type="button" disabled={page <= 1 || loading} onClick={() => loadActions({ page: page - 1 })}>Previous</button>
          <button type="button" disabled={page * pageSize >= total || loading} onClick={() => { setPage(page + 1); loadActions({ page: page + 1 }) }}>Next</button>
        </div>
      ) : null}

      {canUpdate ? <form onSubmit={submit} style={{ display: 'grid', gap: '1rem' }}>
        <section style={cardStyle}>
          <label htmlFor="action-select" style={labelStyle}>Select action/issue</label>
          <select
            id="action-select"
            value={selectedId}
            onChange={(event) => setSelectedId(event.target.value)}
            style={inputStyle}
            disabled={loading}
            required
          >
            <option value="">{loading ? 'Loading repair actions...' : 'Select a repair action...'}</option>
            {actions.map((action) => (
              <option key={action.id} value={action.id}>
                {actionLabel(action)}
              </option>
            ))}
          </select>
          {actions.length === 0 && !loading && !loadError ? (
            <p style={{ margin: '0.75rem 0 0', color: '#64748b' }}>
              No repair actions available.
            </p>
          ) : null}
        </section>

        {selectedAction ? (
          <>
            <section style={cardStyle}>
              <div style={gridStyle}>
                <div>
                  <label style={labelStyle}>Estate/block</label>
                  <input value={form.estate_block} readOnly style={{ ...inputStyle, background: '#f8fafc' }} />
                </div>
                <div>
                  <label htmlFor="location" style={labelStyle}>Location</label>
                  <input
                    id="location"
                    value={form.location}
                    onChange={(event) => setField('location', event.target.value)}
                    style={inputStyle}
                  />
                </div>
              </div>
              <label htmlFor="description" style={labelStyle}>Issue description</label>
              <textarea
                id="description"
                value={form.description}
                onChange={(event) => setField('description', event.target.value)}
                rows={4}
                style={textareaStyle}
              />
            </section>

            <section style={cardStyle}>
              <h2 style={sectionTitleStyle}>Photo</h2>
              {existingPhotos.length ? (
                <div style={{ display: 'flex', gap: '0.75rem', flexWrap: 'wrap', marginBottom: '1rem' }}>
                  {existingPhotos.slice(0, 3).map((url) => (
                    <a key={url} href={url} target="_blank" rel="noopener noreferrer">
                      <img src={url} alt="Existing issue" style={photoStyle} />
                    </a>
                  ))}
                </div>
              ) : (
                <p style={{ margin: '0 0 1rem', color: '#64748b' }}>No existing issue photo found.</p>
              )}
              <PhotoUploadControl
                id="repair-photo"
                value={repairPhotoValue}
                onChange={(urls) => setField('repair_photo_url', urls[0] || '')}
                label="Add repair photo"
                multiple={false}
              />
            </section>

            <section style={cardStyle}>
              <div style={gridStyle}>
                <div>
                  <label htmlFor="job-number" style={labelStyle}>
                    Job number <span style={{ color: '#dc2626' }}>*</span>
                  </label>
                  <input
                    id="job-number"
                    value={form.job_number}
                    onChange={(event) => setField('job_number', event.target.value)}
                    style={inputStyle}
                    required
                  />
                </div>
                <div>
                  <label htmlFor="expected-date" style={labelStyle}>Expected completion date</label>
                  <input
                    id="expected-date"
                    type="date"
                    value={form.expected_completion_date}
                    onChange={(event) => setField('expected_completion_date', event.target.value)}
                    style={inputStyle}
                  />
                </div>
                <div>
                  <label htmlFor="status" style={labelStyle}>Status</label>
                  <select
                    id="status"
                    value={form.status}
                    onChange={(event) => setField('status', event.target.value)}
                    style={inputStyle}
                  >
                    {STATUS_OPTIONS.map((option) => (
                      <option key={option.value} value={option.value}>{option.label}</option>
                    ))}
                  </select>
                </div>
              </div>
              <label htmlFor="repair-notes" style={labelStyle}>Repair notes/update</label>
              <textarea
                id="repair-notes"
                value={form.repair_notes}
                onChange={(event) => setField('repair_notes', event.target.value)}
                rows={5}
                style={textareaStyle}
              />
            </section>
          </>
        ) : null}

        {loadError ? <p style={{ color: '#b91c1c', margin: 0 }}>{loadError}</p> : null}
        {message ? <p style={{ color: '#166534', margin: 0 }}>{message}</p> : null}

        <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
          <button
            type="submit"
            disabled={!selectedAction || saving}
            style={{
              padding: '0.75rem 1.25rem',
              borderRadius: '0.5rem',
              border: 'none',
              background: !selectedAction || saving ? '#9ca3af' : '#1d4ed8',
              color: '#fff',
              fontWeight: 700,
              cursor: !selectedAction || saving ? 'not-allowed' : 'pointer',
            }}
          >
            {saving ? 'Saving...' : 'Update repair action'}
          </button>
        </div>
      </form> : null}
    </div>
  )
}

const cardStyle = {
  background: '#fff',
  border: '1px solid #e5e7eb',
  borderRadius: '0.75rem',
  padding: '1.25rem',
  boxShadow: '0 1px 3px rgba(15, 23, 42, 0.08)',
}

const gridStyle = {
  display: 'grid',
  gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
  gap: '1rem',
  marginBottom: '1rem',
}

const labelStyle = {
  display: 'block',
  marginBottom: '0.4rem',
  fontSize: '0.875rem',
  fontWeight: 600,
  color: '#374151',
}

const sectionTitleStyle = {
  margin: '0 0 1rem',
  fontSize: '1.125rem',
  color: '#111827',
}

const inputStyle = {
  width: '100%',
  padding: '0.75rem',
  border: '1px solid #d1d5db',
  borderRadius: '0.5rem',
  fontSize: '1rem',
  background: '#fff',
  boxSizing: 'border-box',
}

const textareaStyle = {
  ...inputStyle,
  fontFamily: 'inherit',
  resize: 'vertical',
}

const photoStyle = {
  width: 140,
  height: 100,
  objectFit: 'cover',
  borderRadius: '0.5rem',
  border: '1px solid #d1d5db',
}

const choiceStyle = {
  padding: '0.75rem 1.25rem',
  borderRadius: '0.5rem',
  border: '1px solid #cbd5e1',
  color: '#1d4ed8',
  textDecoration: 'none',
  fontWeight: 700,
  background: '#fff',
  display: 'inline-block',
}

const activeChoiceStyle = {
  ...choiceStyle,
  background: '#1d4ed8',
  color: '#fff',
  borderColor: '#1d4ed8',
}

