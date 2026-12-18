import { useState, useEffect, useCallback, useRef } from 'react'
import { HardDrive, LogOut, Check, AlertCircle, Loader2, RefreshCw, FolderOpen, ArrowLeft, Upload, Trash2, Download, Plus, ChevronRight, Share2, X, Link2, Copy } from 'lucide-react'
import { useApi } from '../hooks/useApi'

const API_URL = import.meta.env.VITE_API_URL || ''

const UPLOAD_CHUNK_SIZE = 8 * 1024 * 1024 // 8MB per chunk (large-file resumable upload)

interface DriveInfo {
  id: string
  email: string | null
  label: string | null
  createdAt: string
  storageLimit: number | null
  storageUsed: number | null
  storageTrash: number | null
  appName?: string
}

interface OAuthAppInfo {
  id: string
  name: string
}

interface DriveFile {
  id: string
  name: string
  mimeType: string
  size?: string
  modifiedTime?: string
  webViewLink?: string
}

interface UploadEntry {
  file: File
  segments: string[]
  driveId: string
  baseParentId?: string
}

const MIME_ICONS: Record<string, string> = {
  'application/vnd.google-apps.folder': '📁',
  'application/pdf': '📄',
  'image/jpeg': '🖼', 'image/png': '🖼', 'image/gif': '🖼', 'image/webp': '🖼',
  'video/mp4': '🎬', 'video/webm': '🎬',
  'audio/mpeg': '🎵', 'audio/ogg': '🎵',
  'text/plain': '📝', 'text/markdown': '📝', 'text/csv': '📊',
  'application/zip': '📦',
}

function fileIcon(mime: string) {
  if (mime in MIME_ICONS) return MIME_ICONS[mime]
  if (mime.startsWith('image/')) return '🖼'
  if (mime.startsWith('video/')) return '🎬'
  if (mime.startsWith('audio/')) return '🎵'
  if (mime.includes('spreadsheet') || mime.includes('csv')) return '📊'
  if (mime.includes('document') || mime.includes('word')) return '📝'
  if (mime.includes('presentation')) return '📽'
  return '📄'
}

function formatSize(bytes?: string) {
  if (!bytes) return ''
  const b = parseInt(bytes, 10)
  if (isNaN(b)) return ''
  if (b < 1024) return `${b} B`
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`
  if (b < 1024 * 1024 * 1024) return `${(b / (1024 * 1024)).toFixed(1)} MB`
  return `${(b / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function formatBytes(bytes: number | null) {
  if (bytes === null || bytes === undefined) return ''
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}

function StorageBar({ used, limit }: { used: number | null; limit: number | null }) {
  if (used === null || limit === null || limit === 0) return null
  const pct = Math.min((used / limit) * 100, 100)
  const color = pct > 90 ? 'bg-red-500' : pct > 70 ? 'bg-amber-500' : 'bg-emerald-500'
  return (
    <div className="mt-2">
      <div className="flex items-center justify-between text-xs text-zinc-500 mb-1">
        <span>{formatBytes(used)} used</span>
        <span>{formatBytes(limit)} total</span>
      </div>
      <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
}

function DeleteDialog({ open, fileName, onConfirm, onCancel }: { open: boolean; fileName: string; onConfirm: () => void; onCancel: () => void }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onCancel}>
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-red-500/10 flex items-center justify-center flex-shrink-0">
            <Trash2 className="w-5 h-5 text-red-400" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Delete File</h3>
            <p className="text-xs text-zinc-400 mt-0.5">This action cannot be undone.</p>
          </div>
        </div>
        <p className="text-sm text-zinc-300 mb-6">
          Are you sure you want to delete <span className="font-medium text-zinc-100">"{fileName}"</span>?
        </p>
        <div className="flex justify-end gap-2">
          <button onClick={onCancel} className="px-4 py-2 text-sm text-zinc-400 hover:text-zinc-200 rounded-lg hover:bg-zinc-800 transition-colors">
            Cancel
          </button>
          <button onClick={onConfirm} className="px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded-lg transition-colors">
            Delete
          </button>
        </div>
      </div>
    </div>
  )
}

function SuccessDialog({ open, message, onClose }: { open: boolean; message: string; onClose: () => void }) {
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl p-6 w-full max-w-sm shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center gap-3 mb-4">
          <div className="w-10 h-10 rounded-full bg-emerald-500/10 flex items-center justify-center flex-shrink-0">
            <Check className="w-5 h-5 text-emerald-400" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-zinc-100">Success</h3>
            <p className="text-xs text-zinc-400 mt-0.5">{message}</p>
          </div>
        </div>
        <div className="flex justify-end">
          <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-zinc-900 bg-zinc-50 hover:bg-zinc-200 rounded-lg transition-colors">
            OK
          </button>
        </div>
      </div>
    </div>
  )
}

function ShareDialog({ open, shareUrl, fileName, onClose }: { open: boolean; shareUrl: string; fileName: string; onClose: () => void }) {
  const [copied, setCopied] = useState(false)
  if (!open) return null
  const handleCopy = () => {
    navigator.clipboard.writeText(shareUrl).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    })
  }
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onClick={onClose}>
      <div className="bg-zinc-900 border border-zinc-700 rounded-2xl p-6 w-full max-w-md shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-full bg-blue-500/10 flex items-center justify-center flex-shrink-0">
              <Link2 className="w-5 h-5 text-blue-400" />
            </div>
            <div>
              <h3 className="text-sm font-semibold text-zinc-100">Public Link</h3>
              <p className="text-xs text-zinc-500 truncate max-w-[220px]">{fileName}</p>
            </div>
          </div>
          <button onClick={onClose} className="p-1 text-zinc-500 hover:text-zinc-300 rounded-lg hover:bg-zinc-800">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="bg-zinc-800 border border-zinc-700 rounded-lg p-3 mb-4">
          <p className="text-xs text-zinc-400 break-all select-all font-mono">{shareUrl}</p>
        </div>
        <p className="text-xs text-zinc-500 mb-4">Anyone with this link can view and download this file.</p>
        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="px-4 py-2 text-sm text-zinc-400 hover:text-zinc-200 rounded-lg hover:bg-zinc-800 transition-colors">
            Close
          </button>
          <button onClick={handleCopy} className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors">
            {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
            {copied ? 'Copied!' : 'Copy Link'}
          </button>
        </div>
      </div>
    </div>
  )
}

export function GoogleDrivePage() {
  const { get, post } = useApi()
  const [drives, setDrives] = useState<DriveInfo[]>([])
  const [loading, setLoading] = useState(true)
  const [msg, setMsg] = useState<{ type: 'success' | 'error'; text: string } | null>(null)

  const [selectedDrive, setSelectedDrive] = useState<DriveInfo | null>(null)
  const [files, setFiles] = useState<DriveFile[]>([])
  const [filesLoading, setFilesLoading] = useState(false)
  const [folderStack, setFolderStack] = useState<Array<{ id: string; name: string }>>([])
  const [newFolderName, setNewFolderName] = useState('')
  const [showNewFolder, setShowNewFolder] = useState(false)

  const [newDriveLabel, setNewDriveLabel] = useState('')
  const [showNewLabel, setShowNewLabel] = useState(false)

  const [oauthApps, setOauthApps] = useState<OAuthAppInfo[]>([])
  const [connectApp, setConnectApp] = useState('default')

  const [folderCreateTarget, setFolderCreateTarget] = useState<string | null>(null)
  const [folderCreateName, setFolderCreateName] = useState('')

  const [uploadProgress, setUploadProgress] = useState<{ pct: number; fileName: string; index: number; total: number } | null>(null)
  const uploadControllerRef = useRef<AbortController | null>(null)
  const uploadQueueRef = useRef<UploadEntry[]>([])
  const uploadRunningRef = useRef(false)
  const uploadStatsRef = useRef({ bytes: 0, uploadedBytes: 0, done: 0, failed: 0, total: 0 })
  const driveFolderCacheRef = useRef(new Map<string, string>())

  const [deleteTarget, setDeleteTarget] = useState<DriveFile | null>(null)

  const [shareTarget, setShareTarget] = useState<DriveFile | null>(null)
  const [shareUrl, setShareUrl] = useState('')
  const [deleteSuccess, setDeleteSuccess] = useState('')

  const [linksPending, setLinksPending] = useState(false)
  const [linksJob, setLinksJob] = useState<{ jobId: string; processed: number } | null>(null)
  const [linksError, setLinksError] = useState('')
  const [linksResult, setLinksResult] = useState<Array<{ location: string; filename: string; link: string }> | null>(null)
  const [linksExtInput, setLinksExtInput] = useState('')

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('success') === 'true') {
      setMsg({ type: 'success', text: 'Google Drive connected successfully!' })
      window.history.replaceState({}, '', '/google-drive')
    } else if (params.get('error')) {
      setMsg({ type: 'error', text: `Connection failed: ${params.get('error')}` })
      window.history.replaceState({}, '', '/google-drive')
    }
  }, [])

  const loadDrives = useCallback(async () => {
    try {
      const data = await get<{ drives: DriveInfo[] }>('/api/google/drives')
      setDrives(data.drives || [])
    } catch { /* ignore */ }
    setLoading(false)
  }, [get])

  useEffect(() => { loadDrives() }, [loadDrives])

  useEffect(() => {
    get<{ apps: OAuthAppInfo[] }>('/api/google/apps').then(data => {
      const apps = data.apps || []
      setOauthApps(apps)
      setConnectApp(apps[0]?.id || 'default')
    }).catch(() => {})
  }, [get])

  useEffect(() => { if (msg) { const t = setTimeout(() => setMsg(null), 4000); return () => clearTimeout(t) } }, [msg])

  const handleConnect = (label?: string) => {
    const token = localStorage.getItem('token')
    const base = `${API_URL}/api/google/auth?token=${token}&app=${encodeURIComponent(connectApp)}`
    const url = label ? `${base}&label=${encodeURIComponent(label)}` : base
    window.location.href = url
  }

  const handleDisconnect = async (driveId: string) => {
    try {
      await post(`/api/google/disconnect/${driveId}`)
      setDrives(d => d.filter(dr => dr.id !== driveId))
      if (selectedDrive?.id === driveId) { setSelectedDrive(null); setFiles([]); setFolderStack([]) }
      setMsg({ type: 'success', text: 'Drive disconnected' })
    } catch {
      setMsg({ type: 'error', text: 'Failed to disconnect' })
    }
  }

  const handleRefresh = async (driveId: string) => {
    try {
      await post(`/api/google/refresh/${driveId}`)
      setMsg({ type: 'success', text: 'Token refreshed!' })
    } catch {
      setMsg({ type: 'error', text: 'Failed to refresh — reconnect instead' })
    }
  }

  const loadFiles = useCallback(async (driveId: string, folderId?: string) => {
    setFilesLoading(true)
    try {
      const url = folderId
        ? `/api/google/drive/${driveId}/files?folderId=${folderId}`
        : `/api/google/drive/${driveId}/files`
      const data = await get<{ files: DriveFile[] }>(url)
      setFiles(data.files || [])
    } catch {
      setMsg({ type: 'error', text: 'Failed to load files' })
    }
    setFilesLoading(false)
  }, [get])

  const openDrive = (drive: DriveInfo) => {
    setSelectedDrive(drive)
    setFolderStack([])
    loadFiles(drive.id)
  }

  const openFolder = (file: DriveFile) => {
    if (!selectedDrive) return
    setFolderStack(s => [...s, { id: file.id, name: file.name }])
    loadFiles(selectedDrive.id, file.id)
  }

  const authHeaders = useCallback((): Record<string, string> => {
    const token = localStorage.getItem('token')
    return token ? { Authorization: `Bearer ${token}` } : {}
  }, [])

  const ensureDrivePath = async (
    driveId: string,
    baseParentId: string | undefined,
    segments: string[],
    signal: AbortSignal
  ): Promise<string | undefined> => {
    let parentId = baseParentId
    for (const seg of segments) {
      if (!seg) continue
      const cacheKey = `${parentId || 'root'}/${seg.toLowerCase()}`
      let fid = driveFolderCacheRef.current.get(cacheKey)
      if (!fid) {
        const listRes = await fetch(
          `${API_URL}/api/google/drive/${driveId}/files${parentId ? `?folderId=${encodeURIComponent(parentId)}` : ''}`,
          { headers: authHeaders(), signal }
        )
        if (!listRes.ok) throw new Error('Failed to list folder contents')
        const listData = await listRes.json()
        const existing = (listData.files || []).find(
          (f: DriveFile) => f.mimeType === 'application/vnd.google-apps.folder' && f.name.toLowerCase() === seg.toLowerCase()
        )
        if (existing?.id) {
          fid = existing.id
        } else {
          const createRes = await fetch(`${API_URL}/api/google/drive/${driveId}/folder`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', ...authHeaders() },
            body: JSON.stringify({ name: seg, parentFolderId: parentId }),
            signal,
          })
          if (!createRes.ok) throw new Error(`Failed to create folder "${seg}"`)
          const created = await createRes.json()
          fid = created.folder?.id
        }
        if (fid) driveFolderCacheRef.current.set(cacheKey, fid)
      }
      parentId = fid
    }
    return parentId
  }

  const uploadOneFile = async (
    driveId: string,
    file: File,
    parentFolderId: string | undefined,
    controller: AbortController,
    onChunkProgress: (intraUploaded: number) => void
  ): Promise<void> => {
    const token = localStorage.getItem('token')

    const postJson = (url: string, body: unknown) =>
      fetch(`${API_URL}${url}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
        signal: controller.signal,
      })

    const initBody = {
      fileName: file.name,
      mimeType: file.type || 'application/octet-stream',
      parentFolderId,
      size: file.size,
    }

    const initRes = await postJson(`/api/google/drive/${driveId}/upload/init`, initBody)
    if (!initRes.ok) throw new Error('Failed to start upload')
    const initData = await initRes.json()
    if (initData.error) throw new Error(initData.error)

    let uploadToken = initData.uploadToken as string
    const total = file.size
    let offset = 0
    let expiredRetries = 0
    let lastCommitted = -1

    while (offset < total) {
      if (controller.signal.aborted) throw new Error('Cancelled')

      const end = Math.min(offset + UPLOAD_CHUNK_SIZE, total)
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader()
        reader.onload = () => resolve(reader.result as string)
        reader.onerror = () => reject(new Error('Failed to read file'))
        reader.readAsDataURL(file.slice(offset, end))
      })
      const base64 = dataUrl.split(',')[1] || dataUrl

      const chunkData = await new Promise<any>((resolve, reject) => {
        const xhr = new XMLHttpRequest()
        xhr.open('POST', `${API_URL}/api/google/drive/${driveId}/upload/chunk`)
        xhr.setRequestHeader('Content-Type', 'application/json')
        if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`)

        const onAbort = () => xhr.abort()
        controller.signal.addEventListener('abort', onAbort, { once: true })

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) onChunkProgress(offset + (ev.loaded / ev.total) * (end - offset))
        }
        xhr.onload = () => {
          controller.signal.removeEventListener('abort', onAbort)
          if (xhr.status >= 200 && xhr.status < 300) {
            try { resolve(JSON.parse(xhr.responseText)) } catch { resolve(null) }
          } else {
            reject(new Error(`Upload failed (${xhr.status})`))
          }
        }
        xhr.onerror = () => {
          controller.signal.removeEventListener('abort', onAbort)
          reject(new Error('Upload failed'))
        }
        xhr.send(JSON.stringify({ uploadToken, offset, data: base64 }))
      })

      if (chunkData?.expired && expiredRetries < 2) {
        expiredRetries++
        const reInitRes = await postJson(`/api/google/drive/${driveId}/upload/init`, initBody)
        if (!reInitRes.ok) throw new Error('Failed to restart upload')
        const reInitData = await reInitRes.json()
        if (reInitData.error) throw new Error(reInitData.error)
        uploadToken = reInitData.uploadToken as string
        offset = 0
        lastCommitted = -1
        continue
      }

      if (!chunkData?.ok) throw new Error('Upload failed')

      if (chunkData.done) break

      const committed = typeof chunkData.committed === 'number' ? chunkData.committed : end
      if (committed <= lastCommitted) {
        offset = end
        lastCommitted = end
      } else {
        offset = committed
        lastCommitted = committed
      }
    }

    if (controller.signal.aborted) throw new Error('Cancelled')
  }

  const runQueue = async () => {
    if (uploadRunningRef.current) return
    uploadRunningRef.current = true
    const controller = new AbortController()
    uploadControllerRef.current = controller
    const failedNames: string[] = []

    try {
      while (uploadQueueRef.current.length && !controller.signal.aborted) {
        const entry = uploadQueueRef.current[0]
        const stats = uploadStatsRef.current

        setUploadProgress({
          pct: stats.bytes ? Math.round((stats.uploadedBytes / stats.bytes) * 100) : 0,
          fileName: entry.file.name,
          index: stats.done + stats.failed,
          total: stats.total,
        })

        try {
          const parentId = await ensureDrivePath(entry.driveId, entry.baseParentId, entry.segments, controller.signal)
          const beforeBytes = stats.uploadedBytes
          await uploadOneFile(entry.driveId, entry.file, parentId, controller, (intra) => {
            setUploadProgress((p) =>
              p && stats.bytes ? { ...p, pct: Math.min(99, Math.round(((beforeBytes + intra) / stats.bytes) * 100)) } : p
            )
          })
          stats.done++
          stats.uploadedBytes += entry.file.size
        } catch (err: any) {
          if (controller.signal.aborted || err?.message === 'Cancelled') break
          stats.failed++
          stats.uploadedBytes += entry.file.size
          failedNames.push(entry.file.name)
        }

        uploadQueueRef.current.shift()
        setUploadProgress({
          pct: stats.bytes ? Math.min(99, Math.round((stats.uploadedBytes / stats.bytes) * 100)) : 100,
          fileName: entry.file.name,
          index: stats.done + stats.failed,
          total: stats.total,
        })
      }

      const stats = uploadStatsRef.current
      if (controller.signal.aborted) {
        setMsg({ type: 'error', text: 'Upload cancelled' })
      } else if (stats.failed > 0) {
        setMsg({
          type: 'error',
          text: `Uploaded ${stats.done}/${stats.total} files — failed: ${failedNames.slice(0, 3).join(', ')}${failedNames.length > 3 ? '…' : ''}`,
        })
      } else {
        setMsg({ type: 'success', text: `Uploaded ${stats.done} file${stats.done === 1 ? '' : 's'}!` })
      }

      const driveId = selectedDrive?.id
      if (driveId) loadFiles(driveId, folderStack.length > 0 ? folderStack[folderStack.length - 1].id : undefined)
    } finally {
      uploadQueueRef.current = []
      uploadStatsRef.current = { bytes: 0, uploadedBytes: 0, done: 0, failed: 0, total: 0 }
      uploadRunningRef.current = false
      uploadControllerRef.current = null
      setUploadProgress(null)
    }
  }

  const handleUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = Array.from(e.target.files || [])
    e.target.value = ''
    if (!list.length || !selectedDrive) return

    const baseParentId = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : undefined
    const entries: UploadEntry[] = list.map((f) => {
      const rel = (f as any).webkitRelativePath as string | undefined
      return {
        file: f,
        segments: rel ? rel.split('/').slice(0, -1).filter(Boolean) : [],
        driveId: selectedDrive.id,
        baseParentId,
      }
    })

    const stats = uploadStatsRef.current
    stats.total += entries.length
    stats.bytes += entries.reduce((a, en) => a + en.file.size, 0)
    uploadQueueRef.current.push(...entries)

    void runQueue()
  }

  const handleCancelUpload = () => {
    uploadControllerRef.current?.abort()
  }

  const startPublicLinks = async () => {
    if (!selectedDrive) return
    const folderId = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : undefined
    const basePath = folderStack.map((f) => f.name).join('/') || undefined
    const extensions = linksExtInput
      .split(',')
      .map((s) => s.trim().replace(/^\./, ''))
      .filter(Boolean)
    setLinksPending(false)
    setLinksError('')
    try {
      const res = await post<{ jobId: string }>(`/api/google/drive/${selectedDrive.id}/public-links`, { folderId, basePath, extensions })
      setLinksJob({ jobId: res.jobId, processed: 0 })
      setLinksExtInput('')
    } catch (err: any) {
      setMsg({ type: 'error', text: err?.message || 'Failed to start link generation' })
    }
  }

  useEffect(() => {
    if (!linksJob) return
    let stopped = false
    const tick = async () => {
      try {
        const data = await get<{
          status: 'running' | 'done' | 'error'
          processed: number
          entries?: Array<{ location: string; filename: string; link: string }>
          error?: string
        }>(`/api/google/public-links/${linksJob.jobId}`)
        if (stopped) return
        if (data.status === 'running') {
          setLinksJob((j) => (j ? { ...j, processed: data.processed } : j))
        } else if (data.status === 'done') {
          setLinksJob(null)
          setLinksResult(data.entries || [])
        } else {
          setLinksJob(null)
          setLinksError(data.error || 'Link generation failed')
        }
      } catch { /* keep polling */ }
    }
    const iv = setInterval(tick, 2000)
    void tick()
    return () => { stopped = true; clearInterval(iv) }
  }, [linksJob?.jobId])

  const downloadLinksJson = useCallback(() => {
    if (!linksResult) return
    const blob = new Blob([JSON.stringify(linksResult, null, 2)], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = 'drive-public-links.json'
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }, [linksResult])


  const handleCreateFolder = async () => {
    if (!newFolderName.trim() || !selectedDrive) return
    const parentFolderId = folderStack.length > 0 ? folderStack[folderStack.length - 1].id : undefined
    try {
      await post(`/api/google/drive/${selectedDrive.id}/folder`, {
        name: newFolderName.trim(),
        parentFolderId,
      })
      setMsg({ type: 'success', text: `Folder "${newFolderName.trim()}" created` })
      setNewFolderName('')
      setShowNewFolder(false)
      loadFiles(selectedDrive.id, parentFolderId)
    } catch {
      setMsg({ type: 'error', text: 'Failed to create folder' })
    }
  }

  const handleCreateFolderForDrive = async (driveId: string) => {
    const name = folderCreateName.trim()
    if (!name) return
    try {
      await post(`/api/google/drive/${driveId}/folder`, { name })
      setMsg({ type: 'success', text: `Folder "${name}" created` })
      setFolderCreateTarget(null)
      setFolderCreateName('')
    } catch {
      setMsg({ type: 'error', text: 'Failed to create folder' })
    }
  }

  const handleDeleteFile = async () => {
    if (!selectedDrive || !deleteTarget) return
    const token = localStorage.getItem('token')
    try {
      const res = await fetch(`${API_URL}/api/google/drive/${selectedDrive.id}/file/${deleteTarget.id}`, {
        method: 'DELETE',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      })
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Delete failed' }))
        throw new Error(err.error || 'Delete failed')
      }
      setFiles(f => f.filter(file => file.id !== deleteTarget.id))
      setDeleteSuccess(`"${deleteTarget.name}" deleted successfully`)
    } catch {
      setMsg({ type: 'error', text: 'Delete failed' })
    }
    setDeleteTarget(null)
  }

  const handleShare = async (file: DriveFile) => {
    if (!selectedDrive) return
    setShareTarget(file)
    setShareUrl('')
    try {
      const result = await post<{ webViewLink: string; webContentLink: string }>(`/api/google/drive/${selectedDrive.id}/file/${file.id}/share`)
      setShareUrl(result.webViewLink || result.webContentLink || '')
    } catch {
      setMsg({ type: 'error', text: 'Failed to generate link' })
      setShareTarget(null)
    }
  }

  const handleDownload = (fileId: string) => {
    if (!selectedDrive) return
    const token = localStorage.getItem('token')
    window.open(`${API_URL}/api/google/drive/${selectedDrive.id}/download/${fileId}?token=${token}`, '_blank')
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-2xl font-bold text-zinc-50">Google Drive</h2>
          <p className="text-zinc-400 text-sm mt-1">Manage multiple Google Drive accounts</p>
        </div>
        <div className="flex items-center gap-2">
          {showNewLabel ? (
            <div className="flex items-center gap-2 flex-wrap">
              <input
                value={newDriveLabel}
                onChange={e => setNewDriveLabel(e.target.value)}
                placeholder="Drive label (e.g. Work)"
                className="px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-zinc-200 w-48"
                autoFocus
                onKeyDown={e => { if (e.key === 'Enter') { handleConnect(newDriveLabel || 'My Drive'); setShowNewLabel(false) } if (e.key === 'Escape') setShowNewLabel(false) }}
              />
              {oauthApps.length > 1 && (
                <select
                  value={connectApp}
                  onChange={e => setConnectApp(e.target.value)}
                  className="px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-zinc-200"
                >
                  {oauthApps.map(a => <option key={a.id} value={a.id}>{a.name}</option>)}
                </select>
              )}
              <button onClick={() => { handleConnect(newDriveLabel || 'My Drive'); setShowNewLabel(false) }} className="px-3 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium hover:bg-zinc-200">Connect</button>
              <button onClick={() => setShowNewLabel(false)} className="px-3 py-2 bg-zinc-800 text-zinc-400 rounded-lg text-sm hover:bg-zinc-700">Cancel</button>
            </div>
          ) : (
            <button onClick={() => { setShowNewLabel(true); setNewDriveLabel('') }} className="flex items-center gap-2 px-4 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium hover:bg-zinc-200 transition-colors">
              <Plus className="w-4 h-4" />
              Connect Drive
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className={`flex items-center gap-2 px-4 py-3 rounded-lg text-sm ${msg.type === 'success' ? 'bg-emerald-500/10 text-emerald-400' : 'bg-red-500/10 text-red-400'}`}>
          {msg.type === 'success' ? <Check className="w-4 h-4" /> : <AlertCircle className="w-4 h-4" />}
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center h-24">
          <Loader2 className="w-5 h-5 text-zinc-400 animate-spin" />
        </div>
      ) : drives.length === 0 ? (
        <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-12 text-center">
          <HardDrive className="w-12 h-12 text-zinc-600 mx-auto mb-4" />
          <p className="text-zinc-400">No Google Drive accounts connected.</p>
          <p className="text-zinc-500 text-sm mt-2">Click "Connect Drive" to get started.</p>
        </div>
      ) : selectedDrive ? (
        <div className="space-y-4">
          <div className="flex items-center gap-3 bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3">
            <button onClick={() => { setSelectedDrive(null); setFiles([]); setFolderStack([]) }} className="text-zinc-400 hover:text-zinc-200">
              <ArrowLeft className="w-5 h-5" />
            </button>
            <HardDrive className="w-5 h-5 text-blue-400" />
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-zinc-200 truncate">{selectedDrive.label || 'Google Drive'}</p>
              <p className="text-xs text-zinc-500 truncate">{selectedDrive.email}</p>
            </div>
            <div className="flex items-center gap-2">
              <label className="flex items-center gap-2 px-3 py-1.5 bg-zinc-800 text-zinc-300 rounded-lg text-xs font-medium hover:bg-zinc-700 cursor-pointer transition-colors">
                <Upload className="w-3.5 h-3.5" />
                Files
                <input type="file" multiple className="hidden" onChange={handleUpload} />
              </label>
              <label className="flex items-center gap-2 px-3 py-1.5 bg-zinc-800 text-zinc-300 rounded-lg text-xs font-medium hover:bg-zinc-700 cursor-pointer transition-colors">
                <FolderOpen className="w-3.5 h-3.5" />
                Folder
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={handleUpload}
                  ref={(el) => { if (el) { (el as any).webkitdirectory = true; (el as any).directory = true } }}
                />
              </label>
              <button onClick={() => setShowNewFolder(!showNewFolder)} className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 text-zinc-300 rounded-lg text-xs font-medium hover:bg-zinc-700 transition-colors">
                <FolderOpen className="w-3.5 h-3.5" />
                New Folder
              </button>
              <button onClick={() => setLinksPending(true)} disabled={!!linksJob} className="flex items-center gap-1.5 px-3 py-1.5 bg-zinc-800 text-zinc-300 rounded-lg text-xs font-medium hover:bg-zinc-700 transition-colors disabled:opacity-50">
                <Link2 className="w-3.5 h-3.5" />
                Public Links
              </button>
            </div>
          </div>

          {uploadProgress && (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3">
              <div className="flex items-center justify-between mb-2">
                <p className="text-xs text-zinc-300 truncate max-w-[260px]">
                  Uploading {uploadProgress.index + 1}/{uploadProgress.total}: {uploadProgress.fileName}
                </p>
                <div className="flex items-center gap-3">
                  <span className="text-xs text-zinc-400 tabular-nums">{uploadProgress.pct}%</span>
                  <button onClick={handleCancelUpload} className="p-1 text-zinc-400 hover:text-red-400 rounded transition-colors" title="Cancel upload">
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
              <div className="w-full h-1.5 bg-zinc-800 rounded-full overflow-hidden">
                <div className="h-full rounded-full bg-blue-500 transition-all duration-200" style={{ width: `${uploadProgress.pct}%` }} />
              </div>
            </div>
          )}

          {linksPending && (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 space-y-3">
              <p className="text-xs text-zinc-300">
                Make every file in{' '}
                <span className="text-zinc-100 font-medium">
                  {folderStack.length > 0 ? folderStack[folderStack.length - 1].name : 'this drive'}
                </span>{' '}
                (including subfolders) publicly readable and generate direct download links?
              </p>
              <div className="space-y-1">
                <label className="block text-xs text-zinc-400">File extensions (optional, comma-separated)</label>
                <input
                  value={linksExtInput}
                  onChange={(e) => setLinksExtInput(e.target.value)}
                  placeholder="zip, pdf"
                  className="w-full px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-zinc-200"
                  onKeyDown={(e) => { if (e.key === 'Enter') startPublicLinks() }}
                />
                <p className="text-[11px] text-zinc-500">Leave empty for all file types.</p>
              </div>
              <div className="flex gap-2">
                <button onClick={startPublicLinks} className="px-3 py-1.5 bg-zinc-50 text-zinc-900 rounded-lg text-xs font-medium hover:bg-zinc-200 transition-colors">Generate</button>
                <button onClick={() => { setLinksPending(false); setLinksExtInput('') }} className="px-3 py-1.5 bg-zinc-800 text-zinc-400 rounded-lg text-xs">Cancel</button>
              </div>
            </div>
          )}

          {linksJob && (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl px-4 py-3 flex items-center gap-3">
              <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
              <p className="text-xs text-zinc-300">Processing files…{linksJob.processed > 0 ? ` ${linksJob.processed} done` : ''}</p>
            </div>
          )}

          {linksError && (
            <div className="bg-red-950/40 border border-red-900 rounded-xl px-4 py-3">
              <p className="text-xs text-red-300">{linksError}</p>
            </div>
          )}

          {linksResult && (
            <div className="fixed inset-0 bg-black/70 flex items-center justify-center z-50 p-4">
              <div className="bg-zinc-900 border border-zinc-800 rounded-xl w-full max-w-2xl max-h-[80vh] flex flex-col">
                <div className="flex items-center justify-between px-5 py-4 border-b border-zinc-800">
                  <h3 className="text-sm font-semibold text-zinc-100">{linksResult.length} public link{linksResult.length === 1 ? '' : 's'} generated</h3>
                  <button onClick={() => setLinksResult(null)} className="text-zinc-400 hover:text-zinc-200"><X className="w-4 h-4" /></button>
                </div>
                <div className="overflow-y-auto px-5 py-3 space-y-2 flex-1">
                  {linksResult.map((e, i) => (
                    <div key={i} className="bg-zinc-950/60 border border-zinc-800 rounded-lg px-3 py-2 space-y-0.5">
                      <p className="text-xs text-zinc-400 truncate">{e.location}/{e.filename}</p>
                      <a href={e.link} target="_blank" rel="noreferrer" className="text-xs text-blue-400 hover:underline truncate block">{e.link}</a>
                    </div>
                  ))}
                </div>
                <div className="flex justify-end gap-2 px-5 py-4 border-t border-zinc-800">
                  <button onClick={() => setLinksResult(null)} className="px-3 py-1.5 bg-zinc-800 text-zinc-400 rounded-lg text-xs">Close</button>
                  <button onClick={downloadLinksJson} className="px-3 py-1.5 bg-zinc-50 text-zinc-900 rounded-lg text-xs font-medium hover:bg-zinc-200 transition-colors">Download JSON</button>
                </div>
              </div>
            </div>
          )}

          {folderStack.length > 0 && (
            <div className="flex items-center gap-1 text-sm text-zinc-400 px-1">
              <button onClick={() => { setFolderStack([]); loadFiles(selectedDrive.id) }} className="hover:text-zinc-200">Drive</button>
              {folderStack.map((f, i) => (
                <span key={f.id} className="flex items-center gap-1">
                  <ChevronRight className="w-3 h-3" />
                  <button
                    onClick={() => {
                      const newStack = folderStack.slice(0, i + 1)
                      setFolderStack(newStack)
                      loadFiles(selectedDrive.id, f.id)
                    }}
                    className="hover:text-zinc-200 truncate max-w-[150px]"
                  >
                    {f.name}
                  </button>
                </span>
              ))}
            </div>
          )}

          {showNewFolder && (
            <div className="flex items-center gap-2">
              <input
                value={newFolderName}
                onChange={e => setNewFolderName(e.target.value)}
                placeholder="Folder name"
                className="px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-zinc-200 flex-1"
                autoFocus
                onKeyDown={e => { if (e.key === 'Enter') handleCreateFolder() }}
              />
              <button onClick={handleCreateFolder} className="px-3 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium">Create</button>
              <button onClick={() => setShowNewFolder(false)} className="px-3 py-2 bg-zinc-800 text-zinc-400 rounded-lg text-sm">Cancel</button>
            </div>
          )}

          {filesLoading ? (
            <div className="flex items-center justify-center h-24">
              <Loader2 className="w-5 h-5 text-zinc-400 animate-spin" />
            </div>
          ) : files.length === 0 ? (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl p-8 text-center">
              <FolderOpen className="w-10 h-10 text-zinc-600 mx-auto mb-3" />
              <p className="text-zinc-400 text-sm">This folder is empty</p>
            </div>
          ) : (
            <div className="bg-zinc-900 border border-zinc-800 rounded-xl divide-y divide-zinc-800">
              {files.sort((a, b) => {
                const aFolder = a.mimeType === 'application/vnd.google-apps.folder' ? 0 : 1
                const bFolder = b.mimeType === 'application/vnd.google-apps.folder' ? 0 : 1
                if (aFolder !== bFolder) return aFolder - bFolder
                return (a.name || '').localeCompare(b.name || '')
              }).map(file => (
                <div key={file.id} className="flex items-center gap-3 px-4 py-3 hover:bg-zinc-800/50 transition-colors group">
                  <span className="text-lg w-7 text-center">{fileIcon(file.mimeType)}</span>
                  <div className="flex-1 min-w-0">
                    {file.mimeType === 'application/vnd.google-apps.folder' ? (
                      <button onClick={() => openFolder(file)} className="text-sm text-zinc-200 hover:text-white truncate text-left font-medium">
                        {file.name}
                      </button>
                    ) : (
                      <p className="text-sm text-zinc-200 truncate font-medium">{file.name}</p>
                    )}
                    <p className="text-xs text-zinc-500">
                      {file.modifiedTime ? new Date(file.modifiedTime).toLocaleDateString() : ''}
                      {file.size ? ` · ${formatSize(file.size)}` : ''}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                    {file.mimeType !== 'application/vnd.google-apps.folder' && (
                      <>
                        <button onClick={() => handleShare(file)} className="p-1.5 text-zinc-400 hover:text-blue-400 rounded" title="Share link">
                          <Share2 className="w-4 h-4" />
                        </button>
                        <button onClick={() => handleDownload(file.id)} className="p-1.5 text-zinc-400 hover:text-zinc-200 rounded" title="Download">
                          <Download className="w-4 h-4" />
                        </button>
                      </>
                    )}
                    <button onClick={() => setDeleteTarget(file)} className="p-1.5 text-zinc-400 hover:text-red-400 rounded" title="Delete">
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {drives.map(drive => (
            <div key={drive.id} className="bg-zinc-900 border border-zinc-800 rounded-xl p-4 hover:border-zinc-700 transition-colors">
              <div className="flex items-center gap-4">
                <button onClick={() => openDrive(drive)} className="flex items-center gap-4 flex-1 min-w-0 text-left">
                  <div className="w-10 h-10 rounded-xl bg-blue-500/10 flex items-center justify-center">
                    <HardDrive className="w-5 h-5 text-blue-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-zinc-200 truncate">{drive.label || 'Google Drive'}</p>
                    <p className="text-xs text-zinc-500 truncate">{drive.email}</p>
                    {drive.appName && (
                      <span className="inline-block mt-1 px-1.5 py-0.5 rounded text-[10px] font-medium bg-zinc-800 text-zinc-400">{drive.appName}</span>
                    )}
                    <StorageBar used={drive.storageUsed} limit={drive.storageLimit} />
                  </div>
                  <ChevronRight className="w-4 h-4 text-zinc-500" />
                </button>
                <div className="flex items-center gap-1">
                  <button onClick={() => handleRefresh(drive.id)} className="p-2 text-zinc-400 hover:text-zinc-200 rounded-lg hover:bg-zinc-800 transition-colors" title="Refresh token">
                    <RefreshCw className="w-4 h-4" />
                  </button>
                  <button onClick={() => { setFolderCreateTarget(folderCreateTarget === drive.id ? null : drive.id); setFolderCreateName('') }} className="p-2 text-zinc-400 hover:text-blue-400 rounded-lg hover:bg-zinc-800 transition-colors" title="New folder">
                    <FolderOpen className="w-4 h-4" />
                  </button>
                  <button onClick={() => { if (confirm(`Disconnect ${drive.label || drive.email}?`)) handleDisconnect(drive.id) }} className="p-2 text-zinc-400 hover:text-red-400 rounded-lg hover:bg-zinc-800 transition-colors" title="Disconnect">
                    <LogOut className="w-4 h-4" />
                  </button>
                </div>
              </div>
              {folderCreateTarget === drive.id && (
                <div className="flex items-center gap-2 mt-3">
                  <input
                    value={folderCreateName}
                    onChange={e => setFolderCreateName(e.target.value)}
                    placeholder="Folder name"
                    className="px-3 py-2 bg-zinc-800 border border-zinc-700 rounded-lg text-sm text-zinc-200 flex-1"
                    autoFocus
                    onKeyDown={e => { if (e.key === 'Enter') handleCreateFolderForDrive(drive.id); if (e.key === 'Escape') { setFolderCreateTarget(null); setFolderCreateName('') } }}
                  />
                  <button onClick={() => handleCreateFolderForDrive(drive.id)} className="px-3 py-2 bg-zinc-50 text-zinc-900 rounded-lg text-sm font-medium">Create</button>
                  <button onClick={() => { setFolderCreateTarget(null); setFolderCreateName('') }} className="px-3 py-2 bg-zinc-800 text-zinc-400 rounded-lg text-sm">Cancel</button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <DeleteDialog open={!!deleteTarget} fileName={deleteTarget?.name || ''} onConfirm={handleDeleteFile} onCancel={() => setDeleteTarget(null)} />
      <SuccessDialog open={!!deleteSuccess} message={deleteSuccess} onClose={() => setDeleteSuccess('')} />
      <ShareDialog open={!!shareTarget} shareUrl={shareUrl} fileName={shareTarget?.name || ''} onClose={() => { setShareTarget(null); setShareUrl('') }} />
    </div>
  )
}
