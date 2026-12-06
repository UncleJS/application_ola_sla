// SPDX-License-Identifier: AGPL-3.0-or-later
// Copyright (C) 2026 UncleJS
import { useRef, useState } from 'react'
import type { Dispatch, FormEvent, SetStateAction } from 'react'
import { useParams } from 'react-router-dom'
import { useApp } from '../context/useApp'
import { useToast } from '../components/feedback/toastContext'
import { FieldError, FormStatus, RequiredMark } from '../components/ui/FieldError'
import { fieldA11y, focusFirstInvalid, hasErrors, type FieldErrors } from '../lib/formErrors'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Textarea } from '../components/ui/Textarea'
import { SlideOver } from '../components/layout/SlideOver'
import { ConfirmDialog } from '../components/layout/ConfirmDialog'
import { Pencil, Archive, RotateCcw } from 'lucide-react'
import type { MasterData, MasterDataKey, MasterRow } from '../lib/types'

/** The fresh session token in a PUT /master/users response, if any. */
function sessionTokenFrom(result: unknown): string | null {
  return result && typeof result === 'object' && 'token' in result && typeof result.token === 'string' ? result.token : null
}

// ─── Type definitions ────────────────────────────────────────────────────────

interface ColumnDef {
  key: string
  label: string
  lookupKey?: MasterDataKey
  lookupIdField?: string
  lookupLabelField?: string
}

interface InlineCreateField {
  key: string
  label: string
  placeholder?: string
}

interface FieldDef {
  key: string
  label: string
  type?: 'text' | 'email' | 'password' | 'textarea' | 'select' | 'select-or-create' | 'confirm-password'
  required?: boolean
  editOptional?: boolean   // when true, field is not required during edit
  placeholder?: string
  editPlaceholder?: string
  // for select / select-or-create
  optionsSource?: MasterDataKey
  optionIdField?: string
  optionLabelField?: string
  nullable?: boolean
  // for select-or-create inline creation
  createFields?: InlineCreateField[]
  createApiPath?: string
  createBuildBody?: (form: Record<string, string>) => Record<string, unknown>
  createResultIdField?: string
  createLabel?: string
}

interface EntityConfig {
  title: string
  apiPath: string
  bootstrapKey: MasterDataKey
  idField: string
  columns: ColumnDef[]
  fields: FieldDef[]
  buildBody: (form: Record<string, string>) => Record<string, unknown>
  editBuildBody?: (form: Record<string, string>, row: MasterRow) => Record<string, unknown>
}

// ─── Entity configurations ───────────────────────────────────────────────────

const ENTITY_CONFIGS: Record<string, EntityConfig> = {
  users: {
    title: 'Users',
    apiPath: '/master/users',
    bootstrapKey: 'users',
    idField: 'userAccountId',
    columns: [
      { key: 'fullName', label: 'Full Name' },
      { key: 'emailAddress', label: 'Email' },
      {
        key: 'teamRoleId',
        label: 'Team Role',
        lookupKey: 'teamRoles',
        lookupIdField: 'teamRoleId',
        lookupLabelField: 'roleName',
      },
    ],
    fields: [
      { key: 'fullName', label: 'Full Name', required: true },
      { key: 'emailAddress', label: 'Email Address', required: true, type: 'email' },
      {
        key: 'password',
        label: 'Password',
        type: 'password',
        required: true,
        editOptional: true,
        editPlaceholder: 'Leave blank to keep current password',
      },
      {
        key: 'confirmPassword',
        label: 'Confirm Password',
        type: 'confirm-password',
        required: true,
        editOptional: true,
        editPlaceholder: 'Re-enter new password (if changing)',
      },
      {
        key: 'teamRoleId',
        label: 'Team Role',
        type: 'select',
        nullable: true,
        optionsSource: 'teamRoles',
        optionIdField: 'teamRoleId',
        optionLabelField: 'roleName',
      },
    ],
    buildBody: (f) => ({
      fullName: f.fullName,
      emailAddress: f.emailAddress,
      // No default password: the form requires an explicit, validated one.
      password: f.password,
      isAdmin: false,
      teamRoleId: f.teamRoleId ? Number(f.teamRoleId) : null,
    }),
    editBuildBody: (f) => ({
      fullName: f.fullName,
      emailAddress: f.emailAddress,
      // only send password if the user typed one
      ...(f.password ? { password: f.password } : {}),
      teamRoleId: f.teamRoleId ? Number(f.teamRoleId) : null,
    }),
  },

  clients: {
    title: 'Clients',
    apiPath: '/master/clients',
    bootstrapKey: 'clients',
    idField: 'clientId',
    columns: [
      { key: 'clientName', label: 'Name' },
      { key: 'clientType', label: 'Type' },
    ],
    fields: [
      { key: 'clientName', label: 'Client Name', required: true },
      { key: 'clientType', label: 'Type', placeholder: 'e.g. Commercial, Government' },
    ],
    buildBody: (f) => ({
      clientName: f.clientName,
      clientType: f.clientType || null,
    }),
  },

  'client-areas': {
    title: 'Client Areas',
    apiPath: '/master/client-areas',
    bootstrapKey: 'clientAreas',
    idField: 'clientAreaId',
    columns: [
      { key: 'areaName', label: 'Area Name' },
      { key: 'areaType', label: 'Type' },
      {
        key: 'clientId',
        label: 'Client',
        lookupKey: 'clients',
        lookupIdField: 'clientId',
        lookupLabelField: 'clientName',
      },
    ],
    fields: [
      {
        key: 'clientId',
        label: 'Client',
        type: 'select',
        required: true,
        optionsSource: 'clients',
        optionIdField: 'clientId',
        optionLabelField: 'clientName',
      },
      { key: 'areaName', label: 'Area Name', required: true },
      { key: 'areaType', label: 'Type', placeholder: 'e.g. Department, Region' },
    ],
    buildBody: (f) => ({
      clientId: Number(f.clientId),
      areaName: f.areaName,
      areaType: f.areaType || null,
    }),
  },

  'business-units': {
    title: 'Business Units',
    apiPath: '/master/business-units',
    bootstrapKey: 'businessUnits',
    idField: 'buId',
    columns: [
      { key: 'buName', label: 'Name' },
      {
        key: 'clientId',
        label: 'Client',
        lookupKey: 'clients',
        lookupIdField: 'clientId',
        lookupLabelField: 'clientName',
      },
    ],
    fields: [
      {
        key: 'clientId',
        label: 'Client',
        type: 'select',
        required: true,
        optionsSource: 'clients',
        optionIdField: 'clientId',
        optionLabelField: 'clientName',
      },
      { key: 'buName', label: 'Business Unit Name', required: true },
      { key: 'description', label: 'Description', type: 'textarea' },
    ],
    buildBody: (f) => ({
      clientId: Number(f.clientId),
      buName: f.buName,
      description: f.description || null,
    }),
  },

  teams: {
    title: 'Internal Teams',
    apiPath: '/master/teams',
    bootstrapKey: 'internalTeams',
    idField: 'internalTeamId',
    columns: [
      { key: 'teamName', label: 'Team Name' },
      { key: 'description', label: 'Description' },
      {
        key: 'buId',
        label: 'Business Unit',
        lookupKey: 'businessUnits',
        lookupIdField: 'buId',
        lookupLabelField: 'buName',
      },
    ],
    fields: [
      { key: 'teamName', label: 'Team Name', required: true },
      { key: 'description', label: 'Description', type: 'textarea' },
      {
        key: 'buId',
        label: 'Business Unit',
        type: 'select',
        nullable: true,
        optionsSource: 'businessUnits',
        optionIdField: 'buId',
        optionLabelField: 'buName',
      },
    ],
    buildBody: (f) => ({ teamName: f.teamName, description: f.description || null, buId: f.buId ? Number(f.buId) : null }),
  },

  suppliers: {
    title: 'Suppliers',
    apiPath: '/master/suppliers',
    bootstrapKey: 'suppliers',
    idField: 'supplierId',
    columns: [
      { key: 'supplierName', label: 'Name' },
      { key: 'supplierType', label: 'Type' },
    ],
    fields: [
      { key: 'supplierName', label: 'Supplier Name', required: true },
      { key: 'supplierType', label: 'Type', placeholder: 'e.g. Vendor, Contractor' },
    ],
    buildBody: (f) => ({
      supplierName: f.supplierName,
      supplierType: f.supplierType || null,
    }),
  },

  'service-categories': {
    title: 'Service Categories',
    apiPath: '/master/service-categories',
    bootstrapKey: 'serviceCategories',
    idField: 'serviceCategoryId',
    columns: [
      { key: 'categoryCode', label: 'Code' },
      { key: 'categoryName', label: 'Name' },
    ],
    fields: [
      { key: 'categoryName', label: 'Category Name', required: true },
    ],
    buildBody: (f) => ({ categoryName: f.categoryName }),
  },

  services: {
    title: 'Services',
    apiPath: '/master/services',
    bootstrapKey: 'services',
    idField: 'serviceId',
    columns: [
      { key: 'serviceName', label: 'Name' },
      { key: 'serviceDescription', label: 'Description' },
    ],
    fields: [
      {
        key: 'serviceCategoryId',
        label: 'Category',
        type: 'select',
        nullable: true,
        optionsSource: 'serviceCategories',
        optionIdField: 'serviceCategoryId',
        optionLabelField: 'categoryName',
      },
      { key: 'serviceName', label: 'Service Name', required: true },
      { key: 'serviceDescription', label: 'Description', type: 'textarea' },
      {
        key: 'serviceOwnerTeamId',
        label: 'Owner Team',
        type: 'select',
        nullable: true,
        optionsSource: 'internalTeams',
        optionIdField: 'internalTeamId',
        optionLabelField: 'teamName',
      },
    ],
    buildBody: (f) => ({
      serviceCategoryId: f.serviceCategoryId ? Number(f.serviceCategoryId) : null,
      serviceName: f.serviceName,
      serviceDescription: f.serviceDescription || null,
      serviceOwnerTeamId: f.serviceOwnerTeamId ? Number(f.serviceOwnerTeamId) : null,
    }),
  },

  'measure-categories': {
    title: 'Measure Categories',
    apiPath: '/master/measure-categories',
    bootstrapKey: 'measureCategories',
    idField: 'measureCategoryId',
    columns: [
      { key: 'categoryCode', label: 'Code' },
      { key: 'categoryName', label: 'Name' },
    ],
    fields: [
      { key: 'categoryCode', label: 'Category Code', required: true },
      { key: 'categoryName', label: 'Category Name', required: true },
    ],
    buildBody: (f) => ({ categoryCode: f.categoryCode, categoryName: f.categoryName }),
  },

  'measurement-units': {
    title: 'Measurement Units',
    apiPath: '/master/measurement-units',
    bootstrapKey: 'measurementUnits',
    idField: 'measurementUnitId',
    columns: [
      { key: 'unitCode', label: 'Code' },
      { key: 'unitName', label: 'Name' },
      { key: 'unitSymbol', label: 'Symbol' },
    ],
    fields: [
      { key: 'unitCode', label: 'Unit Code', required: true, placeholder: 'e.g. PCT' },
      { key: 'unitName', label: 'Unit Name', required: true, placeholder: 'e.g. Percentage' },
      { key: 'unitSymbol', label: 'Symbol', placeholder: 'e.g. %' },
    ],
    buildBody: (f) => ({ unitCode: f.unitCode, unitName: f.unitName, unitSymbol: f.unitSymbol || null }),
  },

  'measurement-frequencies': {
    title: 'Measurement Frequencies',
    apiPath: '/master/measurement-frequencies',
    bootstrapKey: 'measurementFrequencies',
    idField: 'measurementFrequencyId',
    columns: [
      { key: 'frequencyCode', label: 'Code' },
      { key: 'frequencyName', label: 'Name' },
    ],
    fields: [
      { key: 'frequencyCode', label: 'Frequency Code', required: true, placeholder: 'e.g. MONTHLY' },
      { key: 'frequencyName', label: 'Frequency Name', required: true, placeholder: 'e.g. Monthly' },
    ],
    buildBody: (f) => ({ frequencyCode: f.frequencyCode, frequencyName: f.frequencyName }),
  },
}

// ─── Component ───────────────────────────────────────────────────────────────


const MIN_PASSWORD_LENGTH = 12

type FormMode = 'create' | 'edit'

/** Rows of one master data list, read generically by field name. */
function masterRows(data: MasterData | null | undefined, key: MasterDataKey): MasterRow[] {
  return (data?.[key] ?? []) as MasterRow[]
}

function rowLabel(config: EntityConfig, row: MasterRow) {
  const label = row[config.columns[0]?.key ?? '']
  return label != null && label !== '' ? String(label) : `#${String(row[config.idField])}`
}

/** The numeric id of a master data row. */
function rowId(config: EntityConfig, row: MasterRow) {
  return Number(row[config.idField])
}

export function MasterPage() {
  const { entity } = useParams<{ entity: string }>()
  const { api, bootstrap, reloadBootstrap, isAdmin, replaceToken } = useApp()
  const { notify } = useToast()
  const createFormRef = useRef<HTMLFormElement>(null)
  const editFormRef = useRef<HTMLFormElement>(null)

  // Create form state
  const [showCreate, setShowCreate] = useState(false)
  const [createForm, setCreateForm] = useState<Record<string, string>>({})
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [createErrors, setCreateErrors] = useState<FieldErrors>({})

  // Edit form state
  const [editRow, setEditRow] = useState<MasterRow | null>(null)
  const [showEdit, setShowEdit] = useState(false)
  const [editForm, setEditForm] = useState<Record<string, string>>({})
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const [editErrors, setEditErrors] = useState<FieldErrors>({})

  // Archive state
  const [archiveRow, setArchiveRow] = useState<MasterRow | null>(null)
  const [archiveReason, setArchiveReason] = useState('')
  const [archiveBusy, setArchiveBusy] = useState(false)

  // Archived records (restore) state
  const [showArchived, setShowArchived] = useState(false)
  const [archivedData, setArchivedData] = useState<MasterData | null>(null)
  const [archivedBusy, setArchivedBusy] = useState(false)
  const [restoreBusyId, setRestoreBusyId] = useState<number | null>(null)
  const archivedAbort = useRef<AbortController | null>(null)

  // Inline select-or-create mini-form state (shared between create/edit)
  const [inlineCreateField, setInlineCreateField] = useState<string | null>(null)
  const [inlineCreateForm, setInlineCreateForm] = useState<Record<string, string>>({})
  const [inlineCreateBusy, setInlineCreateBusy] = useState(false)
  const [inlineCreateError, setInlineCreateError] = useState<string | null>(null)

  const config = entity ? ENTITY_CONFIGS[entity] : undefined

  if (!config) {
    return (
      <div className="py-20 text-center">
        <p className="text-sm text-foreground">
          Unknown entity: <code className="font-mono">{entity}</code>
        </p>
      </div>
    )
  }

  const rows = masterRows(bootstrap?.masterData, config.bootstrapKey)
  const singularTitle = config.title.replace(/ies$/, 'y').replace(/s$/, '')

  // ── Helpers ──────────────────────────────────────────────────────────────

  /** Blank form. Selects start empty: nullable ones mean "None", required ones show "Select…". */
  function emptyForm(): Record<string, string> {
    const empty: Record<string, string> = {}
    for (const f of config!.fields) empty[f.key] = ''
    return empty
  }

  function resolveColumn(col: ColumnDef, row: MasterRow): string {
    const raw = row[col.key]
    const { lookupKey, lookupIdField, lookupLabelField } = col
    if (lookupKey && lookupIdField && lookupLabelField) {
      const match = masterRows(bootstrap?.masterData, lookupKey).find((item) => String(item[lookupIdField]) === String(raw))
      if (match) return match[lookupLabelField] == null ? '—' : String(match[lookupLabelField])
      return raw == null ? '—' : `#${String(raw)}`
    }
    // Missing fields (e.g. other users' e-mail, hidden from non-admins) show as a dash.
    return raw == null || raw === '' ? '—' : String(raw)
  }

  const fieldId = (mode: FormMode, key: string) => `master-${mode}-${key}`

  function isFieldRequired(field: FieldDef, mode: FormMode) {
    return mode === 'edit' ? Boolean(field.required && !field.editOptional) : Boolean(field.required)
  }

  /** Client-side checks; keys are the field element ids so errors can be linked and focused. */
  function validate(form: Record<string, string>, mode: FormMode): FieldErrors {
    const errors: FieldErrors = {}
    for (const field of config!.fields) {
      const value = (form[field.key] ?? '').trim()
      const id = fieldId(mode, field.key)
      if (field.type === 'password' || field.type === 'confirm-password') continue
      if (isFieldRequired(field, mode) && !value) errors[id] = `Enter ${field.label.toLowerCase()}.`
      else if (field.type === 'email' && value && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) errors[id] = 'Enter a valid email address.'
    }
    if (entity === 'users') {
      const password = form.password ?? ''
      const confirm = form.confirmPassword ?? ''
      const changing = mode === 'create' || password !== '' || confirm !== ''
      if (changing) {
        if (!password) errors[fieldId(mode, 'password')] = 'Enter a password.'
        else if (password.length < MIN_PASSWORD_LENGTH) errors[fieldId(mode, 'password')] = `Use at least ${MIN_PASSWORD_LENGTH} characters.`
        else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors[fieldId(mode, 'password')] = 'Use both letters and numbers.'
        if (!confirm) errors[fieldId(mode, 'confirmPassword')] = 'Re-enter the password.'
        else if (password !== confirm) errors[fieldId(mode, 'confirmPassword')] = 'The passwords do not match.'
      }
    }
    return errors
  }

  function resetInline() {
    setInlineCreateField(null)
    setInlineCreateForm({})
    setInlineCreateError(null)
  }

  // ── Create handlers ──────────────────────────────────────────────────────

  function openCreate() {
    setCreateForm(emptyForm())
    setCreateError(null)
    setCreateErrors({})
    resetInline()
    setShowCreate(true)
  }

  async function handleCreate(e: FormEvent) {
    e.preventDefault()
    if (!config) return
    setCreateError(null)
    const errors = validate(createForm, 'create')
    setCreateErrors(errors)
    if (hasErrors(errors)) {
      requestAnimationFrame(() => focusFirstInvalid(createFormRef.current))
      return
    }
    setCreateBusy(true)
    try {
      await api.createMaster(config.apiPath, config.buildBody(createForm))
      setShowCreate(false)
      await reloadBootstrap()
      notify(`${singularTitle} created.`)
    } catch (err) {
      setCreateError((err as Error).message)
    } finally {
      setCreateBusy(false)
    }
  }

  // ── Edit handlers ────────────────────────────────────────────────────────

  function openEdit(row: MasterRow) {
    const pre: Record<string, string> = {}
    for (const f of config!.fields) {
      // Passwords are never prefilled: type one only to change it.
      if (f.type === 'confirm-password' || f.type === 'password') {
        pre[f.key] = ''
      } else {
        const v = row[f.key]
        pre[f.key] = v == null ? '' : String(v)
      }
    }
    setEditRow(row)
    setEditForm(pre)
    setEditError(null)
    setEditErrors({})
    resetInline()
    setShowEdit(true)
  }

  async function handleEdit(e: FormEvent) {
    e.preventDefault()
    if (!config || !editRow) return
    setEditError(null)
    const errors = validate(editForm, 'edit')
    setEditErrors(errors)
    if (hasErrors(errors)) {
      requestAnimationFrame(() => focusFirstInvalid(editFormRef.current))
      return
    }
    setEditBusy(true)
    try {
      const bodyFn = config.editBuildBody ?? config.buildBody
      const result = await api.updateMaster(config.apiPath, rowId(config, editRow), bodyFn(editForm, editRow))
      setShowEdit(false)
      // Changing your own password revokes your old token; the API returns a
      // new one. Storing it re-creates the client and reloads bootstrap, so
      // the old client must not be used for the reload here.
      const freshToken = sessionTokenFrom(result)
      if (freshToken) replaceToken(freshToken)
      else await reloadBootstrap()
      notify(`${singularTitle} saved.`)
    } catch (err) {
      setEditError((err as Error).message)
    } finally {
      setEditBusy(false)
    }
  }

  // ── Archive handlers ─────────────────────────────────────────────────────

  async function handleArchive() {
    if (!config || !archiveRow) return
    setArchiveBusy(true)
    try {
      await api.archiveMaster(config.apiPath, rowId(config, archiveRow), archiveReason.trim())
      const label = rowLabel(config, archiveRow)
      setArchiveRow(null)
      setArchiveReason('')
      await reloadBootstrap()
      if (showArchived) void loadArchived()
      notify(`${label} archived.`)
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setArchiveBusy(false)
    }
  }

  // ── Archived list + restore handlers ─────────────────────────────────────

  // /master/archived is admin-only on the server: never call it for other users.
  async function loadArchived() {
    if (!isAdmin) return
    archivedAbort.current?.abort()
    const controller = new AbortController()
    archivedAbort.current = controller
    setArchivedBusy(true)
    try {
      const data = await api.getArchivedMaster(controller.signal)
      if (!controller.signal.aborted) setArchivedData(data)
    } catch (err) {
      if (!controller.signal.aborted) notify((err as Error).message, 'error')
    } finally {
      if (!controller.signal.aborted) setArchivedBusy(false)
    }
  }

  function toggleArchived() {
    if (!isAdmin) return
    const next = !showArchived
    setShowArchived(next)
    if (next) void loadArchived()
    else archivedAbort.current?.abort()
  }

  async function handleRestore(row: MasterRow) {
    if (!config) return
    const id = rowId(config, row)
    setRestoreBusyId(id)
    try {
      await api.restoreMaster(config.apiPath, id)
      await Promise.all([reloadBootstrap(), loadArchived()])
      notify(`${rowLabel(config, row)} restored.`)
    } catch (err) {
      notify((err as Error).message, 'error')
    } finally {
      setRestoreBusyId(null)
    }
  }

  // ── Inline select-or-create ──────────────────────────────────────────────

  async function handleInlineCreate(field: FieldDef, targetSetter: (v: string) => void) {
    if (!field.createApiPath || !field.createBuildBody || !field.createResultIdField) return
    setInlineCreateError(null)
    setInlineCreateBusy(true)
    try {
      const result = await api.createMaster(field.createApiPath, field.createBuildBody(inlineCreateForm))
      await reloadBootstrap()
      targetSetter(String(result[field.createResultIdField]))
      resetInline()
    } catch (err) {
      setInlineCreateError((err as Error).message)
    } finally {
      setInlineCreateBusy(false)
    }
  }

  // ── Field renderer (shared between create and edit) ──────────────────────

  function renderField(
    field: FieldDef,
    form: Record<string, string>,
    setForm: Dispatch<SetStateAction<Record<string, string>>>,
    mode: FormMode,
    errors: FieldErrors,
  ) {
    const id = fieldId(mode, field.key)
    const value = form[field.key] ?? ''
    const onChange = (val: string) => setForm((f) => ({ ...f, [field.key]: val }))
    const required = isFieldRequired(field, mode)
    const placeholder = mode === 'edit' ? (field.editPlaceholder ?? field.placeholder) : field.placeholder
    const hintId = field.type === 'password' ? `${id}-hint` : undefined
    const a11y = fieldA11y(id, errors[id], hintId)
    const options = field.optionsSource ? masterRows(bootstrap?.masterData, field.optionsSource) : []

    let control
    if (field.type === 'password' || field.type === 'confirm-password') {
      control = (
        <>
          <Input
            {...a11y}
            type="password"
            autoComplete="new-password"
            value={value}
            placeholder={placeholder}
            required={required}
            onChange={(e) => onChange(e.target.value)}
          />
          {field.type === 'password' && (
            <p id={hintId} className="mt-1 text-xs text-foreground">
              At least {MIN_PASSWORD_LENGTH} characters, with letters and numbers.
            </p>
          )}
        </>
      )
    } else if (field.type === 'select-or-create') {
      const inlineOpen = inlineCreateField === field.key
      control = (
        <div className="space-y-2">
          <Select
            {...a11y}
            value={inlineOpen ? '__new__' : value}
            required={required}
            onChange={(e) => {
              if (e.target.value === '__new__') {
                setInlineCreateField(field.key)
                setInlineCreateForm({})
                setInlineCreateError(null)
                onChange('')
              } else {
                setInlineCreateField(null)
                onChange(e.target.value)
              }
            }}
          >
            {field.nullable ? <option value="">— None —</option> : <option value="" disabled>— Select —</option>}
            <option value="__new__">＋ {field.createLabel ?? 'Add new…'}</option>
            {options.map((opt) => (
              <option key={String(opt[field.optionIdField!])} value={String(opt[field.optionIdField!])}>
                {String(opt[field.optionLabelField!] ?? '')}
              </option>
            ))}
          </Select>

          {inlineOpen && (
            <fieldset className="space-y-3 rounded-lg border border-primary bg-background p-3">
              <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-foreground">
                {field.createLabel ?? 'New record'}
              </legend>
              {(field.createFields ?? []).map((cf) => (
                <div key={cf.key}>
                  <label htmlFor={`${id}-new-${cf.key}`} className="mb-1 block text-sm text-foreground">{cf.label}</label>
                  <Input
                    id={`${id}-new-${cf.key}`}
                    value={inlineCreateForm[cf.key] ?? ''}
                    placeholder={cf.placeholder}
                    onChange={(e) => setInlineCreateForm((f) => ({ ...f, [cf.key]: e.target.value }))}
                  />
                </div>
              ))}
              <FormStatus message={inlineCreateError} />
              <div className="flex gap-2">
                <Button disabled={inlineCreateBusy} onClick={() => handleInlineCreate(field, onChange)}>
                  {inlineCreateBusy ? 'Creating…' : 'Create'}
                </Button>
                <Button variant="secondary" onClick={resetInline}>Cancel</Button>
              </div>
            </fieldset>
          )}
        </div>
      )
    } else if (field.type === 'select') {
      control = (
        <Select {...a11y} value={value} required={required} onChange={(e) => onChange(e.target.value)}>
          {field.nullable ? <option value="">— None —</option> : <option value="" disabled>— Select —</option>}
          {options.map((opt) => (
            <option key={String(opt[field.optionIdField!])} value={String(opt[field.optionIdField!])}>
              {String(opt[field.optionLabelField!] ?? '')}
            </option>
          ))}
        </Select>
      )
    } else if (field.type === 'textarea') {
      control = (
        <Textarea {...a11y} value={value} placeholder={placeholder} required={required} onChange={(e) => onChange(e.target.value)} />
      )
    } else {
      control = (
        <Input
          {...a11y}
          type={field.type ?? 'text'}
          value={value}
          placeholder={placeholder}
          required={required}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    }

    return (
      <div key={field.key}>
        <label htmlFor={id} className="mb-1 block text-sm text-foreground">
          {field.label}
          {required && <RequiredMark />}
          {mode === 'edit' && field.editOptional && <span className="ml-1 text-xs"> (optional)</span>}
        </label>
        {control}
        <FieldError fieldId={id} message={errors[id]} />
      </div>
    )
  }

  // ── Render ───────────────────────────────────────────────────────────────

  const tableLabels = Object.fromEntries(
    ['#', ...config.columns.map((c) => c.label)].map((label, i) => [`--label-${i + 2}`, `"${label}"`]),
  )
  const archivedRows = masterRows(archivedData, config.bootstrapKey)

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">{config.title}</h1>
        <div className="flex items-center gap-2">
          {isAdmin && (
            <Button variant="secondary" aria-expanded={showArchived} aria-controls="master-archived" onClick={toggleArchived}>
              {showArchived ? 'Hide archived' : 'Show archived'}
            </Button>
          )}
          {isAdmin && <Button onClick={openCreate}>+ New {singularTitle}</Button>}
        </div>
      </div>
      {!isAdmin && (
        <p className="text-sm text-foreground">Only administrators can change master data. You can view it here.</p>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-background-panel">
        {rows.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-foreground">No {config.title.toLowerCase()} yet.</p>
            {isAdmin && <Button className="mt-4" onClick={openCreate}>Create first record</Button>}
          </div>
        ) : (
          <div className="table-wrapper" role="region" aria-labelledby="master-caption" tabIndex={0}>
            <table className="data-table text-sm">
              <caption id="master-caption" className="px-4 py-3 text-left font-semibold text-foreground">
                {config.title} ({rows.length} record{rows.length !== 1 ? 's' : ''})
              </caption>
              <thead className="border-b border-border">
                <tr className="text-left">
                  <th scope="col" className="w-14 px-4 py-3 font-semibold text-foreground">#</th>
                  {config.columns.map((col) => (
                    <th key={col.key} scope="col" className="px-4 py-3 font-semibold text-foreground">{col.label}</th>
                  ))}
                  {isAdmin && <th scope="col" className="w-24 px-4 py-3 text-right font-semibold text-foreground">Actions</th>}
                </tr>
              </thead>
              <tbody>
                {rows.map((row, i) => {
                  const label = rowLabel(config, row)
                  return (
                    <tr key={String(row[config.idField] ?? i)} style={tableLabels} className="border-b border-border hover:bg-background-elevated">
                      <td className="px-4 py-3 font-mono text-xs text-foreground">{String(row[config.idField])}</td>
                      {config.columns.map((col) => (
                        <td key={col.key} className="px-4 py-3 text-foreground">{resolveColumn(col, row)}</td>
                      ))}
                      {isAdmin && (
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <Button variant="secondary" className="px-3 py-1.5 text-xs" aria-label={`Edit ${label}`} onClick={() => openEdit(row)}>
                              <Pencil aria-hidden="true" size={13} />
                              Edit
                            </Button>
                            <Button
                              variant="secondary"
                              className="px-3 py-1.5 text-xs hover:border-danger"
                              aria-label={`Archive ${label}`}
                              onClick={() => { setArchiveRow(row); setArchiveReason('') }}
                            >
                              <Archive aria-hidden="true" size={13} />
                              Archive
                            </Button>
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {isAdmin && showArchived && (
        <section id="master-archived" aria-labelledby="master-archived-heading" className="overflow-hidden rounded-xl border border-border bg-background-panel">
          <div className="border-b border-border bg-background px-4 py-3">
            <h2 id="master-archived-heading" className="text-sm font-semibold text-foreground">Archived {config.title.toLowerCase()}</h2>
          </div>
          {archivedBusy ? (
            <p role="status" className="p-8 text-center text-sm text-foreground">Loading archived records…</p>
          ) : archivedRows.length === 0 ? (
            <p className="p-8 text-center text-sm text-foreground">No archived {config.title.toLowerCase()}.</p>
          ) : (
            <div className="table-wrapper" role="region" aria-labelledby="master-archived-heading" tabIndex={0}>
              <table className="data-table text-sm">
                <thead className="border-b border-border">
                  <tr className="text-left">
                    <th scope="col" className="w-14 px-4 py-3 font-semibold text-foreground">#</th>
                    {config.columns.map((col) => (
                      <th key={col.key} scope="col" className="px-4 py-3 font-semibold text-foreground">{col.label}</th>
                    ))}
                    <th scope="col" className="px-4 py-3 font-semibold text-foreground">Archive Reason</th>
                    {isAdmin && <th scope="col" className="w-24 px-4 py-3 text-right font-semibold text-foreground">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {archivedRows.map((row, i) => {
                    const id = rowId(config, row)
                    return (
                      <tr
                        key={id ?? i}
                        style={{ ...tableLabels, [`--label-${config.columns.length + 3}`]: '"Archive Reason"' }}
                        className="border-b border-border hover:bg-background-elevated"
                      >
                        <td className="px-4 py-3 font-mono text-xs text-foreground">{id}</td>
                        {config.columns.map((col) => (
                          <td key={col.key} className="px-4 py-3 text-foreground">{resolveColumn(col, row)}</td>
                        ))}
                        <td className="px-4 py-3 text-foreground">{row.archivedReason == null || row.archivedReason === '' ? '—' : String(row.archivedReason)}</td>
                        {isAdmin && (
                          <td className="px-4 py-3 text-right">
                            <Button
                              variant="secondary"
                              className="px-3 py-1.5 text-xs"
                              aria-label={`Restore ${rowLabel(config, row)}`}
                              disabled={restoreBusyId === id}
                              onClick={() => handleRestore(row)}
                            >
                              <RotateCcw aria-hidden="true" size={13} />
                              {restoreBusyId === id ? 'Restoring…' : 'Restore'}
                            </Button>
                          </td>
                        )}
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {isAdmin && (
        <>
          <SlideOver open={showCreate} onClose={() => setShowCreate(false)} title={`New ${singularTitle}`}>
            <form ref={createFormRef} onSubmit={handleCreate} noValidate className="space-y-4">
              {config.fields.map((field) => renderField(field, createForm, setCreateForm, 'create', createErrors))}
              <FormStatus message={createError} />
              <div className="flex gap-3 pt-2">
                <Button type="submit" disabled={createBusy}>{createBusy ? 'Saving…' : 'Create'}</Button>
                <Button variant="secondary" onClick={() => setShowCreate(false)}>Cancel</Button>
              </div>
            </form>
          </SlideOver>

          <SlideOver open={showEdit} onClose={() => setShowEdit(false)} title={`Edit ${singularTitle}`}>
            <form ref={editFormRef} onSubmit={handleEdit} noValidate className="space-y-4">
              {config.fields.map((field) => renderField(field, editForm, setEditForm, 'edit', editErrors))}
              <FormStatus message={editError} />
              <div className="flex gap-3 pt-2">
                <Button type="submit" disabled={editBusy}>{editBusy ? 'Saving…' : 'Save changes'}</Button>
                <Button variant="secondary" onClick={() => setShowEdit(false)}>Cancel</Button>
              </div>
            </form>
          </SlideOver>

          <ConfirmDialog
            open={archiveRow !== null}
            title={`Archive ${singularTitle}?`}
            danger
            pending={archiveBusy}
            confirmLabel="Archive"
            message={
              <>
                <p>
                  Archive <span className="font-semibold">{archiveRow ? rowLabel(config, archiveRow) : ''}</span>? It is
                  hidden from all lists at once and can be restored from "Show archived".
                </p>
                <div className="mt-3">
                  <label htmlFor="master-archive-reason" className="mb-1 block text-sm text-foreground">
                    Reason <span className="text-xs">(optional)</span>
                  </label>
                  <Input
                    id="master-archive-reason"
                    placeholder="e.g. Duplicate, No longer active…"
                    value={archiveReason}
                    onChange={(e) => setArchiveReason(e.target.value)}
                  />
                </div>
              </>
            }
            onConfirm={handleArchive}
            onCancel={() => { setArchiveRow(null); setArchiveReason('') }}
          />
        </>
      )}
    </div>
  )
}
