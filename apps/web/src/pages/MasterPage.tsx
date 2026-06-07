import { useState } from 'react'
import { useParams } from 'react-router-dom'
import { useApp } from '../context/AppContext'
import { Button } from '../components/ui/Button'
import { Input } from '../components/ui/Input'
import { Select } from '../components/ui/Select'
import { Textarea } from '../components/ui/Textarea'
import { SlideOver } from '../components/layout/SlideOver'
import { ConfirmDialog } from '../components/layout/ConfirmDialog'
import { Pencil, Archive, RotateCcw } from 'lucide-react'

// ─── Type definitions ────────────────────────────────────────────────────────

interface ColumnDef {
  key: string
  label: string
  lookupKey?: string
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
  optionsSource?: string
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
  bootstrapKey: string
  idField: string
  columns: ColumnDef[]
  fields: FieldDef[]
  buildBody: (form: Record<string, string>) => Record<string, unknown>
  editBuildBody?: (form: Record<string, string>, row: any) => Record<string, unknown>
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
        placeholder: 'ChangeMe!2026',
        editOptional: true,
        editPlaceholder: 'Leave blank to keep current password',
      },
      {
        key: 'confirmPassword',
        label: 'Confirm Password',
        type: 'confirm-password',
        placeholder: 'Re-enter password',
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
      password: f.password || 'ChangeMe!2026',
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

export function MasterPage() {
  const { entity } = useParams<{ entity: string }>()
  const { api, bootstrap, reloadBootstrap, setError } = useApp()

  // Create form state
  const [showCreate, setShowCreate] = useState(false)
  const [createForm, setCreateForm] = useState<Record<string, string>>({})
  const [createBusy, setCreateBusy] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)

  // Edit form state
  const [editRow, setEditRow] = useState<any>(null)
  const [showEdit, setShowEdit] = useState(false)
  const [editForm, setEditForm] = useState<Record<string, string>>({})
  const [editBusy, setEditBusy] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)

  // Archive state
  const [archiveRow, setArchiveRow] = useState<any>(null)
  const [archiveReason, setArchiveReason] = useState('')
  const [archiveBusy, setArchiveBusy] = useState(false)

  // Archived records (restore) state
  const [showArchived, setShowArchived] = useState(false)
  const [archivedData, setArchivedData] = useState<any>(null)
  const [archivedBusy, setArchivedBusy] = useState(false)
  const [restoreBusyId, setRestoreBusyId] = useState<number | null>(null)

  // Inline select-or-create mini-form state (shared between create/edit)
  const [inlineCreateField, setInlineCreateField] = useState<string | null>(null)
  const [inlineCreateForm, setInlineCreateForm] = useState<Record<string, string>>({})
  const [inlineCreateBusy, setInlineCreateBusy] = useState(false)

  const config = entity ? ENTITY_CONFIGS[entity] : undefined

  if (!config) {
    return (
      <div className="py-20 text-center">
        <p className="text-foreground text-sm">
          Unknown entity: <code className="font-mono">{entity}</code>
        </p>
      </div>
    )
  }

  const rows: any[] = bootstrap?.masterData?.[config.bootstrapKey] ?? []
  const singularTitle = config.title.replace(/ies$/, 'y').replace(/s$/, '')

  // ── Helpers ──────────────────────────────────────────────────────────────

  function emptyForm(): Record<string, string> {
    const empty: Record<string, string> = {}
    for (const f of config!.fields) {
      if ((f.type === 'select' || f.type === 'select-or-create') && f.optionsSource && f.optionIdField) {
        // Pre-seed the first available option so the visible selection matches state
        const opts: any[] = bootstrap?.masterData?.[f.optionsSource] ?? []
        empty[f.key] = opts.length > 0 ? String(opts[0][f.optionIdField]) : ''
      } else {
        empty[f.key] = ''
      }
    }
    return empty
  }

  function resolveColumn(col: ColumnDef, row: any): string {
    const raw = row[col.key]
    if (col.lookupKey && col.lookupIdField && col.lookupLabelField) {
      const list: any[] = bootstrap?.masterData?.[col.lookupKey] ?? []
      const match = list.find((item) => String(item[col.lookupIdField!]) === String(raw))
      return match ? (match[col.lookupLabelField!] ?? '—') : raw == null ? '—' : `#${raw}`
    }
    return raw ?? '—'
  }

  // ── Create handlers ──────────────────────────────────────────────────────

  function openCreate() {
    setCreateForm(emptyForm())
    setCreateError(null)
    setInlineCreateField(null)
    setInlineCreateForm({})
    setShowCreate(true)
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault()
    if (!config) return
    // Confirm password check (users only)
    if (entity === 'users') {
      if (!createForm.password) {
        setCreateError('Password is required')
        return
      }
      if (createForm.password !== createForm.confirmPassword) {
        setCreateError('Passwords do not match')
        return
      }
    }
    setCreateBusy(true)
    setCreateError(null)
    try {
      await api.createMaster(config.apiPath, config.buildBody(createForm))
      setShowCreate(false)
      await reloadBootstrap()
    } catch (err) {
      setCreateError((err as Error).message)
    } finally {
      setCreateBusy(false)
    }
  }

  // ── Edit handlers ────────────────────────────────────────────────────────

  function openEdit(row: any) {
    const pre: Record<string, string> = {}
    for (const f of config!.fields) {
      // skip confirm-password; skip password for edit (user types if they want to change)
      if (f.type === 'confirm-password' || f.key === 'password') {
        pre[f.key] = ''
      } else {
        const v = row[f.key]
        pre[f.key] = v == null ? '' : String(v)
      }
    }
    pre['confirmPassword'] = ''
    setEditRow(row)
    setEditForm(pre)
    setEditError(null)
    setInlineCreateField(null)
    setInlineCreateForm({})
    setShowEdit(true)
  }

  async function handleEdit(e: React.FormEvent) {
    e.preventDefault()
    if (!config || !editRow) return
    // Password change confirmation check (users only)
    if (entity === 'users' && editForm.password) {
      if (editForm.password !== editForm.confirmPassword) {
        setEditError('Passwords do not match')
        return
      }
    }
    setEditBusy(true)
    setEditError(null)
    try {
      const bodyFn = config.editBuildBody ?? config.buildBody
      const id = editRow[config.idField]
      await api.updateMaster(config.apiPath, id, bodyFn(editForm, editRow))
      setShowEdit(false)
      await reloadBootstrap()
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
      const id = archiveRow[config.idField]
      await api.archiveMaster(config.apiPath, id, archiveReason)
      setArchiveRow(null)
      setArchiveReason('')
      await reloadBootstrap()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setArchiveBusy(false)
    }
  }

  // ── Archived list + restore handlers ─────────────────────────────────────

  async function loadArchived() {
    setArchivedBusy(true)
    try {
      setArchivedData(await api.getArchivedMaster())
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setArchivedBusy(false)
    }
  }

  function toggleArchived() {
    const next = !showArchived
    setShowArchived(next)
    if (next) void loadArchived()
  }

  async function handleRestore(row: any) {
    if (!config) return
    const id = row[config.idField]
    setRestoreBusyId(id)
    try {
      await api.restoreMaster(config.apiPath, id)
      await Promise.all([reloadBootstrap(), loadArchived()])
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setRestoreBusyId(null)
    }
  }

  // ── Inline select-or-create ──────────────────────────────────────────────

  async function handleInlineCreate(field: FieldDef, targetSetter: (v: string) => void) {
    if (!field.createApiPath || !field.createBuildBody || !field.createResultIdField) return
    setInlineCreateBusy(true)
    try {
      const result = await api.createMaster(field.createApiPath, field.createBuildBody(inlineCreateForm))
      await reloadBootstrap()
      const newId = result?.[field.createResultIdField]
      targetSetter(String(newId))
      setInlineCreateField(null)
      setInlineCreateForm({})
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setInlineCreateBusy(false)
    }
  }

  // ── Field renderer (shared between create and edit) ──────────────────────

  function renderField(
    field: FieldDef,
    form: Record<string, string>,
    setForm: React.Dispatch<React.SetStateAction<Record<string, string>>>,
    isEdit: boolean,
  ) {
    const value = form[field.key] ?? ''
    const onChange = (val: string) => setForm((f) => ({ ...f, [field.key]: val }))
    const isRequired = isEdit ? (!field.editOptional && field.required) : field.required
    const placeholder = isEdit ? (field.editPlaceholder ?? field.placeholder) : field.placeholder

    // confirm-password: mirrors password field — render as a plain password input
    if (field.type === 'confirm-password') {
      return (
        <Input
          type="password"
          value={value}
          placeholder={placeholder}
          required={!isEdit && isRequired}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    }

    if (field.type === 'select-or-create') {
      return (
        <div className="space-y-2">
          <Select
            value={value}
            onChange={(e) => {
              if (e.target.value === '__new__') {
                setInlineCreateField(field.key)
                setInlineCreateForm({})
                onChange('')
              } else {
                setInlineCreateField(null)
                onChange(e.target.value)
              }
            }}
          >
            {field.nullable && <option value="">— None —</option>}
            <option value="__new__">＋ {field.createLabel ?? 'Add new…'}</option>
            {(bootstrap?.masterData?.[field.optionsSource!] ?? []).map((opt: any) => (
              <option key={opt[field.optionIdField!]} value={String(opt[field.optionIdField!])}>
                {opt[field.optionLabelField!]}
              </option>
            ))}
          </Select>

          {inlineCreateField === field.key && (
            <div className="rounded-lg border border-primary/30 bg-background p-3 space-y-3">
              <p className="text-xs font-semibold text-primary uppercase tracking-wide">
                {field.createLabel ?? 'New record'}
              </p>
              {(field.createFields ?? []).map((cf) => (
                <label key={cf.key} className="block text-sm text-foreground">
                  <span className="block mb-1">{cf.label}</span>
                  <Input
                    value={inlineCreateForm[cf.key] ?? ''}
                    placeholder={cf.placeholder}
                    onChange={(e) =>
                      setInlineCreateForm((f) => ({ ...f, [cf.key]: e.target.value }))
                    }
                  />
                </label>
              ))}
              <div className="flex gap-2">
                <Button
                  type="button"
                  disabled={inlineCreateBusy}
                  onClick={() => handleInlineCreate(field, onChange)}
                >
                  {inlineCreateBusy ? 'Creating…' : 'Create'}
                </Button>
                <Button
                  type="button"
                  className="bg-background-elevated text-foreground"
                  onClick={() => setInlineCreateField(null)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>
      )
    }

    if (field.type === 'select') {
      return (
        <Select value={value} onChange={(e) => onChange(e.target.value)}>
          {field.nullable && <option value="">— None —</option>}
          {(bootstrap?.masterData?.[field.optionsSource!] ?? []).map((opt: any) => (
            <option key={opt[field.optionIdField!]} value={String(opt[field.optionIdField!])}>
              {opt[field.optionLabelField!]}
            </option>
          ))}
        </Select>
      )
    }

    if (field.type === 'textarea') {
      return (
        <Textarea
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      )
    }

    return (
      <Input
        type={field.type ?? 'text'}
        value={value}
        placeholder={placeholder}
        required={isRequired}
        onChange={(e) => onChange(e.target.value)}
      />
    )
  }

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="space-y-5">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="text-2xl font-bold text-foreground">{config.title}</h1>
        <div className="flex items-center gap-2">
          <Button
            className="bg-background-elevated text-foreground"
            onClick={toggleArchived}
          >
            {showArchived ? 'Hide archived' : 'Show archived'}
          </Button>
          <Button onClick={openCreate}>+ New {singularTitle}</Button>
        </div>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-border bg-background-panel overflow-hidden">
        {rows.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-foreground/50">No {config.title.toLowerCase()} yet.</p>
            <Button className="mt-4" onClick={openCreate}>Create first record</Button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border bg-background">
                <tr className="text-left">
                  <th className="px-4 py-3 font-semibold text-foreground w-14">#</th>
                  {config.columns.map((col) => (
                    <th key={col.key} className="px-4 py-3 font-semibold text-foreground">{col.label}</th>
                  ))}
                  <th className="px-4 py-3 font-semibold text-foreground w-24 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row: any, i: number) => (
                  <tr
                    key={row[config.idField] ?? i}
                    className="border-b border-border/30 hover:bg-background-elevated transition"
                  >
                    <td className="px-4 py-3 text-foreground/40 text-xs font-mono">{row[config.idField]}</td>
                    {config.columns.map((col) => (
                      <td key={col.key} className="px-4 py-3 text-foreground">
                        {resolveColumn(col, row)}
                      </td>
                    ))}
                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        <button
                          title="Edit"
                          onClick={() => openEdit(row)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-white/5 border border-white/10 text-foreground hover:bg-white/10 hover:border-white/20 transition-colors"
                        >
                          <Pencil size={13} />
                          Edit
                        </button>
                        <button
                          title="Archive"
                          onClick={() => { setArchiveRow(row); setArchiveReason('') }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-white/5 border border-white/10 text-foreground hover:bg-red-950/60 hover:border-red-700/50 hover:text-red-400 transition-colors"
                        >
                          <Archive size={13} />
                          Archive
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <p className="text-xs text-foreground/40">{rows.length} record{rows.length !== 1 ? 's' : ''}</p>

      {/* ── Archived records ─────────────────────────────────────────────── */}
      {showArchived && (
        <div className="rounded-xl border border-border bg-background-panel overflow-hidden">
          <div className="border-b border-border bg-background px-4 py-3">
            <h2 className="text-sm font-semibold text-foreground">Archived {config.title.toLowerCase()}</h2>
          </div>
          {archivedBusy ? (
            <div className="p-8 text-center">
              <p className="text-sm text-foreground/50">Loading archived records…</p>
            </div>
          ) : (() => {
            const archivedRows: any[] = archivedData?.[config.bootstrapKey] ?? []
            if (archivedRows.length === 0) {
              return (
                <div className="p-8 text-center">
                  <p className="text-sm text-foreground/50">No archived {config.title.toLowerCase()}.</p>
                </div>
              )
            }
            return (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead className="border-b border-border bg-background">
                    <tr className="text-left">
                      <th className="px-4 py-3 font-semibold text-foreground w-14">#</th>
                      {config.columns.map((col) => (
                        <th key={col.key} className="px-4 py-3 font-semibold text-foreground">{col.label}</th>
                      ))}
                      <th className="px-4 py-3 font-semibold text-foreground">Archive Reason</th>
                      <th className="px-4 py-3 font-semibold text-foreground w-24 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {archivedRows.map((row: any, i: number) => (
                      <tr
                        key={row[config.idField] ?? i}
                        className="border-b border-border/30 hover:bg-background-elevated transition"
                      >
                        <td className="px-4 py-3 text-foreground/40 text-xs font-mono">{row[config.idField]}</td>
                        {config.columns.map((col) => (
                          <td key={col.key} className="px-4 py-3 text-foreground">
                            {resolveColumn(col, row)}
                          </td>
                        ))}
                        <td className="px-4 py-3 text-foreground">{row.archivedReason ?? '—'}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            title="Restore"
                            disabled={restoreBusyId === row[config.idField]}
                            onClick={() => handleRestore(row)}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium bg-white/5 border border-white/10 text-foreground hover:bg-green-950/60 hover:border-green-700/50 transition-colors disabled:opacity-50"
                          >
                            <RotateCcw size={13} />
                            {restoreBusyId === row[config.idField] ? 'Restoring…' : 'Restore'}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )
          })()}
        </div>
      )}

      {/* ── Create SlideOver ─────────────────────────────────────────────── */}
      <SlideOver open={showCreate} onClose={() => setShowCreate(false)} title={`New ${singularTitle}`}>
        <form onSubmit={handleCreate} className="space-y-4">
          {config.fields.map((field) => (
            <label key={field.key} className="block text-sm text-foreground">
              <span className="block mb-1">
                {field.label}
                {field.required && field.type !== 'confirm-password' && (
                  <span className="text-red-400 ml-0.5">*</span>
                )}
              </span>
              {renderField(field, createForm, setCreateForm, false)}
            </label>
          ))}

          {createError && (
            <p className="text-sm text-red-400 font-medium">{createError}</p>
          )}

          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={createBusy}>{createBusy ? 'Saving…' : 'Create'}</Button>
            <Button
              type="button"
              className="bg-background-elevated text-foreground"
              onClick={() => setShowCreate(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      </SlideOver>

      {/* ── Edit SlideOver ───────────────────────────────────────────────── */}
      <SlideOver open={showEdit} onClose={() => setShowEdit(false)} title={`Edit ${singularTitle}`}>
        <form onSubmit={handleEdit} className="space-y-4">
          {config.fields.map((field) => (
            <label key={field.key} className="block text-sm text-foreground">
              <span className="block mb-1">
                {field.label}
                {!field.editOptional && field.required && field.type !== 'confirm-password' && (
                  <span className="text-red-400 ml-0.5">*</span>
                )}
                {field.editOptional && (
                  <span className="ml-1 text-xs text-foreground/40">(optional)</span>
                )}
              </span>
              {renderField(field, editForm, setEditForm, true)}
            </label>
          ))}

          {editError && (
            <p className="text-sm text-red-400 font-medium">{editError}</p>
          )}

          <div className="flex gap-3 pt-2">
            <Button type="submit" disabled={editBusy}>{editBusy ? 'Saving…' : 'Save changes'}</Button>
            <Button
              type="button"
              className="bg-background-elevated text-foreground"
              onClick={() => setShowEdit(false)}
            >
              Cancel
            </Button>
          </div>
        </form>
      </SlideOver>

      {/* ── Archive ConfirmDialog ────────────────────────────────────────── */}
      <ConfirmDialog
        open={archiveRow !== null}
        title={`Archive ${singularTitle}`}
        danger
        confirmLabel={archiveBusy ? 'Archiving…' : 'Archive'}
        message={
          <div className="space-y-3">
            <p>
              Archive <span className="font-semibold text-foreground">
                {archiveRow ? (
                  archiveRow[config.columns[0]?.key] ?? `#${archiveRow[config.idField]}`
                ) : ''}
              </span>? It will be hidden from all lists immediately.
            </p>
            <label className="block text-sm">
              <span className="block mb-1 text-foreground/70">Reason <span className="text-foreground/40">(optional)</span></span>
              <input
                className="w-full rounded-md border border-border bg-background px-3 py-2 text-sm text-foreground placeholder:text-foreground/40 outline-none focus:border-primary"
                placeholder="e.g. Duplicate, No longer active…"
                value={archiveReason}
                onChange={(e) => setArchiveReason(e.target.value)}
              />
            </label>
          </div>
        }
        onConfirm={handleArchive}
        onCancel={() => { setArchiveRow(null); setArchiveReason('') }}
      />
    </div>
  )
}
