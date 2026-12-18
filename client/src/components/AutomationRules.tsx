import { useState, useEffect, useRef } from 'react'
import { Plus, Trash2, ToggleLeft, ToggleRight, Upload, X, Link2, Pencil, ChevronDown, Search } from 'lucide-react'
import { useApi } from '../hooks/useApi'

const API_URL = import.meta.env.VITE_API_URL || ''

interface AutomationRule {
  id: string
  name: string
  platform: string
  triggerType: string
  triggerValue: string
  triggerMode: string
  actionType: string
  actionPayload: string
  isActive: boolean
  createdAt: string
}

interface ScheduledPost {
  id: string
  platform: string
  pageId: string | null
  content: string
  mediaUrls: string | null
  scheduledAt: string
  status: string
}

export function AutomationRules() {
  const { get, post, put, del, loading } = useApi()
  const [rules, setRules] = useState<AutomationRule[]>([])
  const [posts, setPosts] = useState<ScheduledPost[]>([])
  const [showForm, setShowForm] = useState(false)
  const [formData, setFormData] = useState({
    name: '',
    platform: 'facebook',
    triggerType: 'keyword_comment',
    triggerValue: '',
    triggerMode: 'anywhere',
    actionType: 'send_dm',
    actionPayload: '{"replyText":"","dmText":""}',
    replyText: '',
    mediaType: 'none',
    mediaUrls: [] as string[],
    fileName: '',
    caption: '',
    contactJid: '',
    contactJids: [] as string[],
    contactGroupId: '',
    contactGroupIds: [] as string[],
    savedGroupListNames: [] as string[],
    options: [] as Array<{ id: string; label: string; reply: string }>,
  })
  const [uploadLoading, setUploadLoading] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [editingRule, setEditingRule] = useState<string | null>(null)
  const [contacts, setContacts] = useState<Array<{ id: string; name?: string; notify?: string; phoneNumber?: string }>>([])
  const [contactsLoading, setContactsLoading] = useState(false)
  const [groups, setGroups] = useState<Array<{ id: string; name: string; memberJids: string[] }>>([])
  const [savedGroupLists, setSavedGroupLists] = useState<Array<{ id: string; name: string; groups: string[] }>>([])
  const [importedContacts, setImportedContacts] = useState<Array<{ id: string; name?: string; phoneNumber?: string }>>([])
  const [contactGroupSearch, setContactGroupSearch] = useState('')
  const [contactSearch, setContactSearch] = useState('')
  const [showContactPicker, setShowContactPicker] = useState(false)
  const [showGroupPicker, setShowGroupPicker] = useState(false)
  const contactPickerRef = useRef<HTMLDivElement>(null)
  const groupPickerRef = useRef<HTMLDivElement>(null)
  const [postForm, setPostForm] = useState({
    platform: 'facebook',
    pageId: '',
    content: '',
    scheduledAt: '',
  })
  const [showPostForm, setShowPostForm] = useState(false)
  const [editingPost, setEditingPost] = useState<string | null>(null)
  const [fbPages, setFbPages] = useState<Array<{ id: string; pageId: string; pageName: string | null }>>([])

  useEffect(() => {
    loadData()
  }, [])

  async function loadData() {
    try {
      const rulesData = await get<{ rules: AutomationRule[] }>('/api/automation/rules')
      const postsData = await get<{ posts: ScheduledPost[] }>('/api/automation/posts')
      setRules(rulesData.rules || [])
      setPosts(postsData.posts || [])
      try {
        const pagesData = await get<{ pages: Array<{ id: string; pageId: string; pageName: string | null }> }>('/api/facebook/pages')
        setFbPages(pagesData.pages || [])
      } catch {
        setFbPages([])
      }
    } catch {
      // handle error silently
    }
  }

  async function fetchContacts() {
    setContactsLoading(true)
    try {
      const [cData, gData, iData, slData] = await Promise.all([
        get<{ contacts: Array<{ id: string; name?: string; notify?: string; phoneNumber?: string }> }>('/api/whatsapp/contacts'),
        get<{ groups: Array<{ id: string; name: string; memberJids: string[] }> }>('/api/whatsapp/contact-groups'),
        get<{ contacts: Array<{ id: string; name?: string; phoneNumber?: string }> }>('/api/whatsapp/contacts/imported'),
        get<{ lists: Array<{ id: string; name: string; groups: string[] }> }>('/api/whatsapp/group-lists'),
      ])
      setContacts(cData.contacts || [])
      setGroups(gData.groups || [])
      setImportedContacts(iData.contacts || [])
      setSavedGroupLists(slData.lists || [])
    } catch {
      setContacts([])
      setGroups([])
      setImportedContacts([])
      setSavedGroupLists([])
    } finally {
      setContactsLoading(false)
    }
  }

  useEffect(() => {
    if (showForm && formData.platform === 'whatsapp') {
      fetchContacts()
    }
  }, [showForm, formData.platform])

  useEffect(() => {
    if (!showContactPicker && !showGroupPicker) return
    function handleClick(e: MouseEvent) {
      if (contactPickerRef.current && !contactPickerRef.current.contains(e.target as Node)) {
        setShowContactPicker(false)
        setContactSearch('')
      }
      if (groupPickerRef.current && !groupPickerRef.current.contains(e.target as Node)) {
        setShowGroupPicker(false)
        setContactGroupSearch('')
      }
    }
    document.addEventListener('mousedown', handleClick)
    return () => document.removeEventListener('mousedown', handleClick)
  }, [showContactPicker, showGroupPicker])

  function buildPayload(): string {
    const p: Record<string, unknown> = {}
    if (formData.actionType === 'facebook_feed') {
      p.actionType = 'facebook_feed'
      if (formData.contactJids.length) p.contactJid = formData.contactJids[0]
      if (formData.contactGroupIds.length) p.contactGroupId = formData.contactGroupIds[0]
    } else if (formData.mediaType === 'interactive') {
      p.interactive = true
      p.replyText = formData.replyText
      p.options = formData.options.filter(o => o.label.trim() && o.reply.trim())
    } else if (formData.mediaType === 'none') {
      p.replyText = formData.replyText
    } else {
      p.mediaType = formData.mediaType
      p.mediaUrls = formData.mediaUrls
      if (formData.fileName) p.fileName = formData.fileName
      if (formData.caption) p.caption = formData.caption
    }
    if (formData.actionType !== 'facebook_feed') {
      if (formData.contactJids.length) {
        p.contactJid = formData.contactJids[0]
        p.contactJids = formData.contactJids
      }
      if (formData.contactGroupIds.length) {
        p.contactGroupId = formData.contactGroupIds[0]
        p.contactGroupIds = formData.contactGroupIds
      }
      if (formData.savedGroupListNames.length) {
        p.savedGroupListNames = formData.savedGroupListNames
      }
    }
    return JSON.stringify(p)
  }

  async function createRule() {
    try {
      const body = { ...formData, actionPayload: buildPayload() }
      if (editingRule) {
        await put(`/api/automation/rules/${editingRule}`, body)
      } else {
        await post('/api/automation/rules', body)
      }
      setShowForm(false)
      resetForm()
      await loadData()
    } catch {
      // handle error
    }
  }

  function addUrl(url: string) {
    if (url.trim()) setFormData({ ...formData, mediaUrls: [...formData.mediaUrls, url.trim()] })
  }

  function removeUrl(index: number) {
    setFormData({ ...formData, mediaUrls: formData.mediaUrls.filter((_, i) => i !== index) })
  }

  async function handleUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = e.target.files
    if (!files?.length) return
    setUploadLoading(true)
    setUploadProgress(0)
    try {
      const fd = new FormData()
      for (const f of files) fd.append('files', f)
      const token = localStorage.getItem('token')
      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) setUploadProgress(Math.round((ev.loaded / ev.total) * 100))
        }
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            const data = JSON.parse(xhr.responseText)
            if (data.urls) setFormData((prev) => ({ ...prev, mediaUrls: [...prev.mediaUrls, ...data.urls] }))
            resolve()
          } else {
            reject(new Error('Upload failed'))
          }
        }
        xhr.onerror = () => reject(new Error('Upload failed'))
        xhr.open('POST', `${API_URL}/api/upload`)
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)
        xhr.send(fd)
      })
    } catch {
      // upload failed silently
    } finally {
      setUploadLoading(false)
      setUploadProgress(0)
      e.target.value = ''
    }
  }

  async function toggleRule(rule: AutomationRule) {
    try {
      await put(`/api/automation/rules/${rule.id}`, { isActive: !rule.isActive })
      await loadData()
    } catch {
      // handle error
    }
  }

  function startEdit(rule: AutomationRule) {
    setEditingRule(rule.id)
    const payload = parsePayload(rule.actionPayload)
    setFormData({
      name: rule.name,
      platform: rule.platform,
      triggerType: rule.triggerType,
      triggerValue: rule.triggerValue,
      triggerMode: rule.triggerMode || 'anywhere',
      actionType: rule.actionType,
      actionPayload: rule.actionPayload,
      replyText: payload.replyText || '',
      mediaType: payload.interactive ? 'interactive' : (payload.mediaType || 'none'),
      mediaUrls: payload.mediaUrls || [],
      fileName: payload.fileName || '',
      caption: payload.caption || '',
      contactJid: payload.contactJid || '',
      contactJids: payload.contactJids || (payload.contactJid ? [payload.contactJid] : []),
      contactGroupId: payload.contactGroupId || '',
      contactGroupIds: payload.contactGroupIds || (payload.contactGroupId ? [payload.contactGroupId] : []),
      savedGroupListNames: payload.savedGroupListNames || [],
      options: payload.options || [],
    })
    setShowForm(true)
  }

  function parsePayload(payload: string) {
    try {
      return JSON.parse(payload)
    } catch {
      return {}
    }
  }

  function resetForm() {
    setEditingRule(null)
    setFormData({
      name: '',
      platform: 'facebook',
      triggerType: 'keyword_comment',
      triggerValue: '',
      triggerMode: 'anywhere',
      actionType: 'send_dm',
      actionPayload: '{"replyText":"","dmText":""}',
      replyText: '',
      mediaType: 'none',
      mediaUrls: [],
      fileName: '',
      caption: '',
      contactJid: '',
      contactJids: [],
      contactGroupId: '',
      contactGroupIds: [],
      savedGroupListNames: [],
      options: [],
    })
  }

  async function deleteRule(id: string) {
    try {
      await del(`/api/automation/rules/${id}`)
      await loadData()
    } catch {
      // handle error
    }
  }

  async function savePost() {
    try {
      const localDate = new Date(postForm.scheduledAt)
      if (isNaN(localDate.getTime())) return
      const body = { ...postForm, scheduledAt: localDate.toISOString() }
      if (editingPost) {
        await put(`/api/automation/posts/${editingPost}`, body)
      } else {
        await post('/api/automation/posts', body)
      }
      setShowPostForm(false)
      setEditingPost(null)
      setPostForm({ platform: 'facebook', pageId: '', content: '', scheduledAt: '' })
      await loadData()
    } catch {
      // handle error
    }
  }

  function startEditPost(post: ScheduledPost) {
    setEditingPost(post.id)
    const d = new Date(post.scheduledAt)
    const localISO = new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16)
    setPostForm({
      platform: post.platform,
      pageId: post.pageId || '',
      content: post.content,
      scheduledAt: localISO,
    })
    setShowPostForm(true)
  }

  async function deletePost(id: string) {
    try {
      await del(`/api/automation/posts/${id}`)
      await loadData()
    } catch {
      // handle error
    }
  }

  const isFacebookFeed = formData.actionType === 'facebook_feed'

  return (
    <div className="space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold text-zinc-50">Automation Rules</h2>
          <p className="text-zinc-400 text-sm mt-1">Trigger-Action rules for comments and messages</p>
        </div>
        <button
          onClick={() => setShowForm(!showForm)}
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium hover:bg-zinc-200 transition-colors"
        >
          <Plus className="w-4 h-4" />
          New Rule
        </button>
      </div>

      {showForm && (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-6 space-y-4">
          <h3 className="text-lg font-semibold text-zinc-50">{editingRule ? 'Edit Rule' : 'Create Rule'}</h3>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Name</label>
              <input
                type="text"
                value={formData.name}
                onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
              />
            </div>
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Platform</label>
              <select
                value={formData.platform}
                onChange={(e) => {
                  const p = e.target.value
                  setFormData({ ...formData, platform: p, actionType: p === 'whatsapp' ? formData.actionType : 'send_dm' })
                }}
                className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
              >
                <option value="facebook">Facebook</option>
                <option value="instagram">Instagram</option>
                <option value="whatsapp">WhatsApp</option>
              </select>
            </div>
            {formData.platform === 'whatsapp' && (
              <div>
                <label className="block text-sm text-zinc-400 mb-1">Action Type</label>
                <select
                  value={formData.actionType}
                  onChange={(e) => setFormData({ ...formData, actionType: e.target.value })}
                  className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
                >
                  <option value="send_dm">Send DM</option>
                  <option value="facebook_feed">Post to Facebook Feed</option>
                </select>
              </div>
            )}
            {formData.platform === 'whatsapp' && (
              <div className="space-y-3">
                {contactsLoading && <p className="text-[11px] text-zinc-500">Loading contacts and groups...</p>}
                {/* ── Groups picker (Contact Groups + Saved Group Lists) ── */}
                <div>
                  <label className="block text-sm text-zinc-400 mb-1">Groups</label>
                  <div className="flex flex-wrap gap-1 mb-1.5">
                    {formData.contactGroupIds.map((gId) => {
                      const g = groups.find(x => x.id === gId)
                      return g ? (
                        <span key={gId} className="inline-flex items-center gap-1 px-2 py-0.5 bg-violet-600/20 text-violet-300 text-xs rounded-full">
                          {g.name}
                          <button type="button" onClick={() => setFormData({ ...formData, contactGroupIds: formData.contactGroupIds.filter(id => id !== gId) })} className="hover:text-white">&times;</button>
                        </span>
                      ) : null
                    })}
                    {formData.savedGroupListNames.map((listName) => (
                      <span key={listName} className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-600/20 text-emerald-300 text-xs rounded-full">
                        {listName}
                        <span className="text-[10px] text-emerald-500/70">list</span>
                        <button type="button" onClick={() => setFormData({ ...formData, savedGroupListNames: formData.savedGroupListNames.filter(n => n !== listName) })} className="hover:text-white">&times;</button>
                      </span>
                    ))}
                  </div>
                  <div className="relative" ref={groupPickerRef}>
                    <button
                      type="button"
                      onClick={() => { setShowGroupPicker(!showGroupPicker); if (!showGroupPicker) setContactGroupSearch('') }}
                      className="w-full flex items-center justify-between px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-zinc-50 focus:outline-none focus:border-zinc-500"
                    >
                      <span className="text-xs text-zinc-400">Add groups...</span>
                      <ChevronDown className={`w-4 h-4 text-zinc-500 shrink-0 transition-transform ${showGroupPicker ? 'rotate-180' : ''}`} />
                    </button>
                    {showGroupPicker && (
                      <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-zinc-800 border border-zinc-700 rounded-lg shadow-xl max-h-60 flex flex-col">
                        <div className="p-2 border-b border-zinc-700/50">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={contactGroupSearch}
                              onChange={(e) => setContactGroupSearch(e.target.value)}
                              placeholder="Search groups..."
                              className="w-full pl-8 pr-2 py-1.5 bg-zinc-900 border border-zinc-700 rounded-md text-xs text-zinc-50 placeholder-zinc-600 focus:outline-none focus:border-zinc-500"
                              autoFocus
                            />
                          </div>
                        </div>
                        <div className="overflow-y-auto flex-1">
                          {groups.filter(g => !contactGroupSearch || g.name.toLowerCase().includes(contactGroupSearch.toLowerCase())).length === 0 && savedGroupLists.filter(l => !contactGroupSearch || l.name.toLowerCase().includes(contactGroupSearch.toLowerCase())).length === 0 && (
                            <p className="text-xs text-zinc-500 text-center py-4">No groups found.</p>
                          )}
                          {groups.filter(g => !contactGroupSearch || g.name.toLowerCase().includes(contactGroupSearch.toLowerCase())).length > 0 && (
                            <div className="pt-1">
                              <p className="px-3 py-1 text-[10px] text-zinc-500 font-semibold uppercase tracking-wider">Contact Groups</p>
                              {groups
                                .filter(g => !contactGroupSearch || g.name.toLowerCase().includes(contactGroupSearch.toLowerCase()))
                                .map(g => {
                                  const selected = formData.contactGroupIds.includes(g.id)
                                  return (
                                    <button
                                      key={g.id}
                                      type="button"
                                      onClick={() => {
                                        setFormData({
                                          ...formData,
                                          contactGroupIds: selected
                                            ? formData.contactGroupIds.filter(id => id !== g.id)
                                            : [...formData.contactGroupIds, g.id],
                                        })
                                      }}
                                      className={`w-full text-left px-3 py-1.5 text-xs transition-colors flex items-center gap-2 ${selected ? 'bg-violet-600/20 text-violet-300' : 'text-zinc-50 hover:bg-zinc-700/50'}`}
                                    >
                                      <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center text-[8px] ${selected ? 'bg-violet-600 border-violet-600' : 'border-zinc-500'}`}>{selected ? '✓' : ''}</span>
                                      {g.name} <span className="text-zinc-500">({g.memberJids.length} members)</span>
                                    </button>
                                  )
                                })}
                            </div>
                          )}
                          {savedGroupLists.filter(l => !contactGroupSearch || l.name.toLowerCase().includes(contactGroupSearch.toLowerCase())).length > 0 && (
                            <div className="pt-1 pb-1">
                              <p className="px-3 py-1 text-[10px] text-zinc-500 font-semibold uppercase tracking-wider">Group Lists</p>
                              {savedGroupLists
                                .filter(l => !contactGroupSearch || l.name.toLowerCase().includes(contactGroupSearch.toLowerCase()))
                                .map(l => {
                                  const selected = formData.savedGroupListNames.includes(l.name)
                                  return (
                                    <button
                                      key={l.id}
                                      type="button"
                                      onClick={() => {
                                        setFormData({
                                          ...formData,
                                          savedGroupListNames: selected
                                            ? formData.savedGroupListNames.filter(n => n !== l.name)
                                            : [...formData.savedGroupListNames, l.name],
                                        })
                                      }}
                                      className={`w-full text-left px-3 py-1.5 text-xs transition-colors flex items-center gap-2 ${selected ? 'bg-emerald-600/20 text-emerald-300' : 'text-zinc-50 hover:bg-zinc-700/50'}`}
                                    >
                                      <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center text-[8px] ${selected ? 'bg-emerald-600 border-emerald-600' : 'border-zinc-500'}`}>{selected ? '✓' : ''}</span>
                                      {l.name} <span className="text-zinc-500">({l.groups.length} groups)</span>
                                    </button>
                                  )
                                })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
                {/* ── Contacts picker ── */}
                <div>
                  <label className="block text-sm text-zinc-400 mb-1">Contacts (phone numbers)</label>
                  <div className="flex flex-wrap gap-1 mb-1.5">
                    {formData.contactJids.map((jid) => {
                      const c = [...contacts, ...importedContacts].find(x => x.id === jid)
                      const label = c ? (c.name || (c as any).notify || c.phoneNumber || jid.replace('@s.whatsapp.net', '')) : jid.replace('@s.whatsapp.net', '')
                      return (
                        <span key={jid} className="inline-flex items-center gap-1 px-2 py-0.5 bg-violet-600/20 text-violet-300 text-xs rounded-full">
                          {label}
                          <button type="button" onClick={() => setFormData({ ...formData, contactJids: formData.contactJids.filter(id => id !== jid) })} className="hover:text-white">&times;</button>
                        </span>
                      )
                    })}
                  </div>
                  <div className="relative" ref={contactPickerRef}>
                    <button
                      type="button"
                      onClick={() => { setShowContactPicker(!showContactPicker); if (!showContactPicker) setContactSearch('') }}
                      className="w-full flex items-center justify-between px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-zinc-50 focus:outline-none focus:border-zinc-500"
                    >
                      <span className="text-xs text-zinc-400">Add contacts...</span>
                      <ChevronDown className={`w-4 h-4 text-zinc-500 shrink-0 transition-transform ${showContactPicker ? 'rotate-180' : ''}`} />
                    </button>
                    {showContactPicker && (
                      <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-zinc-800 border border-zinc-700 rounded-lg shadow-xl max-h-60 flex flex-col">
                        <div className="p-2 border-b border-zinc-700/50">
                          <div className="relative">
                            <Search className="w-3.5 h-3.5 text-zinc-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              value={contactSearch}
                              onChange={(e) => setContactSearch(e.target.value)}
                              placeholder="Search contacts..."
                              className="w-full pl-8 pr-2 py-1.5 bg-zinc-900 border border-zinc-700 rounded-md text-xs text-zinc-50 placeholder-zinc-600 focus:outline-none focus:border-zinc-500"
                              autoFocus
                            />
                          </div>
                        </div>
                        <div className="overflow-y-auto flex-1">
                          {contacts.length === 0 && importedContacts.length === 0 && (
                            <p className="text-xs text-zinc-500 text-center py-4">No contacts loaded. Use the WhatsApp panel to fetch contacts first.</p>
                          )}
                          {contacts.filter(c => !contactSearch || (c.name || c.notify || c.phoneNumber || c.id).toLowerCase().includes(contactSearch.toLowerCase())).length > 0 && (
                            <div className="pt-1">
                              <p className="px-3 py-1 text-[10px] text-zinc-500 font-semibold uppercase tracking-wider">WhatsApp Contacts</p>
                              {contacts
                                .filter(c => !contactSearch || (c.name || c.notify || c.phoneNumber || c.id).toLowerCase().includes(contactSearch.toLowerCase()))
                                .map(c => {
                                  const selected = formData.contactJids.includes(c.id)
                                  const label = c.name || c.notify || c.phoneNumber?.replace('@s.whatsapp.net', '') || c.id.replace('@s.whatsapp.net', '')
                                  return (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() => {
                                        setFormData({
                                          ...formData,
                                          contactJids: selected
                                            ? formData.contactJids.filter(id => id !== c.id)
                                            : [...formData.contactJids, c.id],
                                        })
                                      }}
                                      className={`w-full text-left px-3 py-1.5 text-xs transition-colors flex items-center gap-2 ${selected ? 'bg-violet-600/20 text-violet-300' : 'text-zinc-50 hover:bg-zinc-700/50'}`}
                                    >
                                      <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center text-[8px] ${selected ? 'bg-violet-600 border-violet-600' : 'border-zinc-500'}`}>{selected ? '✓' : ''}</span>
                                      {label}
                                    </button>
                                  )
                                })}
                            </div>
                          )}
                          {importedContacts.filter(c => !contactSearch || (c.name || c.phoneNumber || c.id).toLowerCase().includes(contactSearch.toLowerCase())).length > 0 && (
                            <div className="pt-1 pb-1">
                              <p className="px-3 py-1 text-[10px] text-zinc-500 font-semibold uppercase tracking-wider">Imported Contacts</p>
                              {importedContacts
                                .filter(c => !contactSearch || (c.name || c.phoneNumber || c.id).toLowerCase().includes(contactSearch.toLowerCase()))
                                .map(c => {
                                  const selected = formData.contactJids.includes(c.id)
                                  const label = c.name || c.phoneNumber || c.id.replace('@s.whatsapp.net', '')
                                  return (
                                    <button
                                      key={c.id}
                                      type="button"
                                      onClick={() => {
                                        setFormData({
                                          ...formData,
                                          contactJids: selected
                                            ? formData.contactJids.filter(id => id !== c.id)
                                            : [...formData.contactJids, c.id],
                                        })
                                      }}
                                      className={`w-full text-left px-3 py-1.5 text-xs transition-colors flex items-center gap-2 ${selected ? 'bg-violet-600/20 text-violet-300' : 'text-zinc-50 hover:bg-zinc-700/50'}`}
                                    >
                                      <span className={`w-3.5 h-3.5 rounded border flex items-center justify-center text-[8px] ${selected ? 'bg-violet-600 border-violet-600' : 'border-zinc-500'}`}>{selected ? '✓' : ''}</span>
                                      {label}
                                    </button>
                                  )
                                })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            )}
            {!isFacebookFeed && (
              <>
              <div>
                <label className="block text-sm text-zinc-400 mb-1">Trigger Words (comma-separated)</label>
                <input
                  type="text"
                  value={formData.triggerValue}
                  onChange={(e) => setFormData({ ...formData, triggerValue: e.target.value })}
                  placeholder="e.g. tool, pizza, menu"
                  className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
                />
              </div>
              <div>
                <label className="block text-sm text-zinc-400 mb-1">Trigger Match Mode</label>
                <select
                  value={formData.triggerMode}
                  onChange={(e) => setFormData({ ...formData, triggerMode: e.target.value })}
                  className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
                >
                  <option value="beginning">Beginning of sentence</option>
                  <option value="anywhere">Anywhere (exact word)</option>
                </select>
              </div>
              </>
            )}
            {isFacebookFeed && (
              <div className="md:col-span-2">
                <div className="bg-blue-500/10 border border-blue-500/20 rounded-lg px-4 py-3 text-sm text-blue-400">
                  When you send a message to your own WhatsApp number, it will be published to your connected Facebook Page.
                  Images will be posted as photos, documents as link previews.
                </div>
              </div>
            )}
            {!isFacebookFeed && formData.mediaType === 'none' && (
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Reply Text</label>
              <input
                type="text"
                value={formData.replyText}
                onChange={(e) => setFormData({ ...formData, replyText: e.target.value })}
                placeholder="Thank you for your message!"
                className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
              />
            </div>
            )}
            {!isFacebookFeed && (
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Media Type</label>
              <select
                value={formData.mediaType}
                onChange={(e) => setFormData({ ...formData, mediaType: e.target.value })}
                className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
              >
                <option value="none">Text only (no media)</option>
                <option value="interactive">Interactive (MCQ)</option>
                <option value="image">Image</option>
                <option value="audio">Audio</option>
                <option value="video">Video</option>
                <option value="document">Document</option>
              </select>
            </div>
            )}
            {!isFacebookFeed && formData.mediaType === 'interactive' && (
              <div className="md:col-span-2 space-y-3">
                <div>
                  <label className="block text-sm text-zinc-400 mb-1">Prompt Text</label>
                  <input
                    type="text"
                    value={formData.replyText}
                    onChange={(e) => setFormData({ ...formData, replyText: e.target.value })}
                    placeholder="What would you like to order?"
                    className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="block text-sm text-zinc-400">Options</label>
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, options: [...formData.options, { id: 'opt_' + Date.now(), label: '', reply: '' }] })}
                      className="text-xs text-violet-400 hover:text-violet-300 transition-colors"
                    >
                      + Add Option
                    </button>
                  </div>
                  <div className="space-y-2">
                    {formData.options.length === 0 && (
                      <p className="text-xs text-zinc-500 text-center py-4">No options added yet.</p>
                    )}
                    {formData.options.map((opt, i) => (
                      <div key={opt.id} className="flex items-start gap-2 bg-zinc-800/50 rounded-lg p-2">
                        <div className="flex-1 space-y-1.5 min-w-0">
                          <input
                            type="text"
                            value={opt.label}
                            onChange={(e) => {
                              const next = [...formData.options]
                              next[i] = { ...next[i], label: e.target.value }
                              setFormData({ ...formData, options: next })
                            }}
                            placeholder="Option label (shown to user)"
                            className="w-full px-2.5 py-1.5 bg-zinc-800 border border-zinc-700 rounded text-xs text-zinc-50 placeholder-zinc-600 focus:outline-none focus:border-zinc-500"
                          />
                          <input
                            type="text"
                            value={opt.reply}
                            onChange={(e) => {
                              const next = [...formData.options]
                              next[i] = { ...next[i], reply: e.target.value }
                              setFormData({ ...formData, options: next })
                            }}
                            placeholder="Follow-up reply sent when user picks this"
                            className="w-full px-2.5 py-1.5 bg-zinc-800 border border-zinc-700 rounded text-xs text-zinc-50 placeholder-zinc-600 focus:outline-none focus:border-zinc-500"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setFormData({ ...formData, options: formData.options.filter((_, j) => j !== i) })}
                          className="text-zinc-500 hover:text-red-400 transition-colors mt-1 shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {!isFacebookFeed && formData.mediaType !== 'none' && formData.mediaType !== 'interactive' && (
              <>
                <div className="md:col-span-2">
                  <label className="block text-sm text-zinc-400 mb-1">Media URLs</label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      id="url-input"
                      placeholder="https://example.com/image.jpg"
                      className="flex-1 px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm font-mono focus:outline-none focus:border-zinc-500"
                    />
                    <button
                      onClick={() => {
                        const input = document.getElementById('url-input') as HTMLInputElement
                        addUrl(input.value)
                        input.value = ''
                      }}
                      className="px-3 py-2 bg-zinc-700 text-zinc-300 rounded-lg text-sm hover:bg-zinc-600 transition-colors"
                    >
                      <Link2 className="w-4 h-4" />
                    </button>
                    <label className="px-3 py-2 bg-indigo-600 text-white rounded-lg text-sm hover:bg-indigo-500 transition-colors cursor-pointer flex items-center gap-1 min-w-[90px] justify-center">
                      {uploadLoading ? (
                        <span className="text-xs font-mono">{uploadProgress}%</span>
                      ) : (
                        <><Upload className="w-4 h-4" /><span className="hidden sm:inline">Upload</span></>
                      )}
                      <input type="file" multiple accept="image/*,audio/*,video/*,.pdf,.doc,.docx" onChange={handleUpload} className="hidden" />
                    </label>
                  </div>
                  {formData.mediaUrls.length > 0 && (
                    <div className="mt-2 space-y-1">
                      {formData.mediaUrls.map((url, i) => (
                        <div key={i} className="flex items-center gap-2 px-3 py-1.5 bg-zinc-800 rounded text-xs text-zinc-400 font-mono">
                          <span className="flex-1 truncate">{url}</span>
                          <button onClick={() => removeUrl(i)} className="text-zinc-500 hover:text-red-400 shrink-0">
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
                {formData.mediaType === 'document' && (
                  <div>
                    <label className="block text-sm text-zinc-400 mb-1">File Name</label>
                    <input
                      type="text"
                      value={formData.fileName}
                      onChange={(e) => setFormData({ ...formData, fileName: e.target.value })}
                      placeholder="brochure.pdf"
                      className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
                    />
                  </div>
                )}
                <div>
                  <label className="block text-sm text-zinc-400 mb-1">Caption</label>
                  <input
                    type="text"
                    value={formData.caption}
                    onChange={(e) => setFormData({ ...formData, caption: e.target.value })}
                    placeholder="Optional caption for the media"
                    className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
                  />
                </div>
              </>
            )}
          </div>
          <div className="flex gap-3">
            <button
              onClick={createRule}
              disabled={loading}
              className="px-4 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium hover:bg-zinc-200 transition-colors disabled:opacity-50"
            >
              {loading ? 'Saving...' : editingRule ? 'Update' : 'Create'}
            </button>
            <button
              onClick={() => { setShowForm(false); resetForm() }}
              className="px-4 py-2 bg-zinc-800 text-zinc-300 rounded-lg text-sm hover:bg-zinc-700 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-800">
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Name</th>
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Platform</th>
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Trigger</th>
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Active</th>
                <th className="text-right px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody>
              {rules.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-zinc-500">
                    No automation rules yet. Create your first one!
                  </td>
                </tr>
              )}
              {rules.map((rule) => (
                <tr key={rule.id} className="border-b border-zinc-800/50">
                  <td className="px-4 py-3 text-zinc-50 whitespace-nowrap">{rule.name}</td>
                  <td className="px-4 py-3 text-zinc-400 capitalize whitespace-nowrap">{rule.platform}{rule.actionType === 'facebook_feed' ? ' (Feed)' : ''}</td>
                  <td className="px-4 py-3 text-zinc-400 whitespace-nowrap">
                    "{rule.triggerValue}" <span className="text-zinc-500 text-xs">({rule.triggerMode || 'anywhere'})</span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <button onClick={() => toggleRule(rule)}>
                      {rule.isActive ? (
                        <ToggleRight className="w-5 h-5 text-emerald-400" />
                      ) : (
                        <ToggleLeft className="w-5 h-5 text-zinc-500" />
                      )}
                    </button>
                  </td>
                  <td className="px-4 py-3 text-right whitespace-nowrap">
                    <div className="flex items-center justify-end gap-2">
                      <button
                        onClick={() => startEdit(rule)}
                        className="text-zinc-500 hover:text-emerald-400 transition-colors"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => deleteRule(rule.id)}
                        className="text-zinc-500 hover:text-red-400 transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-4">
        <div>
          <h3 className="text-lg font-semibold text-zinc-50">Scheduled Posts</h3>
          <p className="text-zinc-400 text-sm mt-1">Content queued for publishing</p>
        </div>
        <button
          onClick={() => setShowPostForm(!showPostForm)}
          className="w-full sm:w-auto flex items-center justify-center gap-2 px-4 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium hover:bg-zinc-200 transition-colors"
        >
          <Plus className="w-4 h-4" />
          Schedule Post
        </button>
      </div>

{showPostForm && (
  <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-6 space-y-4">
    <h3 className="text-lg font-semibold text-zinc-50">{editingPost ? 'Edit Scheduled Post' : 'New Scheduled Post'}</h3>
          <div className="space-y-4">
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Platform</label>
              <select
                value={postForm.platform}
                onChange={(e) => setPostForm({ ...postForm, platform: e.target.value })}
                className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
              >
                <option value="facebook">Facebook</option>
                <option value="instagram">Instagram</option>
              </select>
            </div>
            {postForm.platform === 'facebook' && (
              <div>
                <label className="block text-sm text-zinc-400 mb-1">Facebook Page</label>
                <select
                  value={postForm.pageId}
                  onChange={(e) => setPostForm({ ...postForm, pageId: e.target.value })}
                  className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
                >
                  <option value="">{fbPages.length === 0 ? 'No linked pages - connect one first' : 'Select a page...'}</option>
                  {fbPages.map((p) => (
                    <option key={p.pageId} value={p.pageId}>{p.pageName || p.pageId}</option>
                  ))}
                </select>
              </div>
            )}
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Content</label>
              <textarea
                value={postForm.content}
                onChange={(e) => setPostForm({ ...postForm, content: e.target.value })}
                rows={3}
                className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
              />
            </div>
            <div>
              <label className="block text-sm text-zinc-400 mb-1">Schedule Date</label>
              <input
                type="datetime-local"
                value={postForm.scheduledAt}
                onChange={(e) => setPostForm({ ...postForm, scheduledAt: e.target.value })}
                className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-zinc-50 text-sm focus:outline-none focus:border-zinc-500"
              />
            </div>
          </div>
          <div className="flex gap-3">
            <button
              onClick={savePost}
              disabled={loading}
              className="px-4 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium hover:bg-zinc-200 transition-colors disabled:opacity-50"
            >
              {loading ? 'Saving...' : editingPost ? 'Update' : 'Schedule'}
            </button>
            <button
              onClick={() => { setShowPostForm(false); setEditingPost(null); setPostForm({ platform: 'facebook', pageId: '', content: '', scheduledAt: '' }) }}
              className="px-4 py-2 bg-zinc-800 text-zinc-300 rounded-lg text-sm hover:bg-zinc-700 transition-colors"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="bg-zinc-900 border border-zinc-800 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-zinc-800">
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Content</th>
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Platform</th>
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Scheduled</th>
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Status</th>
                <th className="text-left px-4 py-3 text-zinc-400 font-medium whitespace-nowrap">Actions</th>
              </tr>
            </thead>
            <tbody>
              {posts.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-zinc-500">
                    No scheduled posts
                  </td>
                </tr>
              )}
              {posts.map((post) => (
                <tr key={post.id} className="border-b border-zinc-800/50">
                  <td className="px-4 py-3 text-zinc-50 max-w-xs truncate">{post.content}</td>
                  <td className="px-4 py-3 text-zinc-400 capitalize whitespace-nowrap">{post.platform}</td>
                  <td className="px-4 py-3 text-zinc-400 whitespace-nowrap">
                    {new Date(post.scheduledAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <span className={`text-xs px-2 py-0.5 rounded-full ${
                      post.status === 'published' ? 'bg-emerald-500/10 text-emerald-400' :
                      post.status === 'failed' ? 'bg-red-500/10 text-red-400' :
                      'bg-zinc-500/10 text-zinc-400'
                    }`}>
                      {post.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => startEditPost(post)}
                        className="text-zinc-400 hover:text-zinc-50 transition-colors"
                        title="Edit"
                      >
                        <Pencil className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => deletePost(post.id)}
                        className="text-zinc-400 hover:text-red-400 transition-colors"
                        title="Delete"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
