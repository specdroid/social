import { Router, Response } from 'express'
import { PrismaClient } from '@prisma/client'
import { randomBytes } from 'crypto'
import { requireAuth } from '../middleware/auth'
import { AuthRequest } from '../middleware/checkPremium'
import { AppError } from '../middleware/errorHandler'

const prisma = new PrismaClient()
const router = Router()

const DEFAULT_REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || 'http://localhost:3001/api/google/callback'

const SCOPES = ['https://www.googleapis.com/auth/drive']

interface GoogleOAuthApp {
  id: string
  name: string
  clientId: string
  clientSecret: string
  redirectUri: string
}

function loadGoogleApps(): GoogleOAuthApp[] {
  const apps: GoogleOAuthApp[] = []
  try {
    const raw = process.env.GOOGLE_APPS
    if (raw) {
      const parsed = JSON.parse(raw)
      if (Array.isArray(parsed)) {
        for (const a of parsed) {
          if (a && a.id && a.clientId && a.clientSecret) {
            apps.push({
              id: String(a.id),
              name: String(a.name || a.id),
              clientId: String(a.clientId),
              clientSecret: String(a.clientSecret),
              redirectUri: String(a.redirectUri || DEFAULT_REDIRECT_URI),
            })
          }
        }
      }
    }
  } catch { /* ignore malformed GOOGLE_APPS */ }

  if (process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET) {
    apps.unshift({
      id: 'default',
      name: process.env.GOOGLE_DEFAULT_APP_NAME || 'Personal',
      clientId: process.env.GOOGLE_CLIENT_ID,
      clientSecret: process.env.GOOGLE_CLIENT_SECRET,
      redirectUri: DEFAULT_REDIRECT_URI,
    })
  }

  return apps
}

const GOOGLE_APPS = loadGoogleApps()

function getGoogleApp(id?: string): GoogleOAuthApp {
  if (id) {
    const app = GOOGLE_APPS.find(a => a.id === id)
    if (app) return app
  }
  return GOOGLE_APPS[0]
}

async function refreshAccessToken(refreshToken: string, app?: GoogleOAuthApp): Promise<{ access_token: string; expires_in: number } | null> {
  const a = app || getGoogleApp()
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: a.clientId,
      client_secret: a.clientSecret,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  })
  const data: any = await res.json()
  if (data.error) return null
  return data
}

async function getAccessToken(driveId: string): Promise<string> {
  let drive = await prisma.googleDrive.findUnique({ where: { id: driveId } })
  if (!drive) throw new AppError(404, 'Google Drive not found')
  const app = getGoogleApp(drive.oauthApp || 'default')
  if (drive.expiresAt < new Date() && drive.refreshToken) {
    const refreshed = await refreshAccessToken(drive.refreshToken, app)
    if (refreshed) {
      drive = await prisma.googleDrive.update({
        where: { id: driveId },
        data: { accessToken: refreshed.access_token, expiresAt: new Date(Date.now() + refreshed.expires_in * 1000) },
      })
    }
  }
  if (drive.expiresAt < new Date()) throw new AppError(400, 'Google Drive token expired, please reconnect')
  return drive.accessToken
}

async function getAccessTokenForUser(userId: string): Promise<string> {
  const drive = await prisma.googleDrive.findFirst({ where: { userId } })
  if (!drive) throw new AppError(400, 'Google Drive not connected')
  return getAccessToken(drive.id)
}

async function uploadToGoogleDrive(accessToken: string, fileName: string, mimeType: string, content: string | Buffer, parentFolderId?: string) {
  const metadata: any = { name: fileName, mimeType }
  if (parentFolderId) metadata.parents = [parentFolderId]

  const form = new FormData()
  form.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
  form.append('file', new Blob([content], { type: mimeType }))

  const res = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart', {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: form,
  })
  const data: any = await res.json()
  if (data.error) throw new Error(data.error.message)
  return data
}

// ── OAuth: start ──
router.get('/auth', async (req: AuthRequest, res: Response) => {
  const token = req.query.token as string
  if (!token) { res.status(401).json({ error: 'Authentication required' }); return }

  let userId: string
  try {
    const jwt = require('jsonwebtoken')
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { userId: string }
    userId = decoded.userId
  } catch { res.status(401).json({ error: 'Invalid token' }); return }

  const app = getGoogleApp((req.query.app as string) || 'default')
  const label = (req.query.label as string) || 'My Drive'
  const state = JSON.stringify({ userId, label, app: app.id })

  const params = new URLSearchParams({
    client_id: app.clientId,
    redirect_uri: app.redirectUri,
    response_type: 'code',
    scope: SCOPES.join(' '),
    access_type: 'offline',
    prompt: 'consent',
    state,
  })
  res.redirect(`https://accounts.google.com/o/oauth2/auth?${params.toString()}`)
})

// ── OAuth: callback ──
router.get('/callback', async (req: AuthRequest, res: Response) => {
  const { code, state: stateStr, error } = req.query
  const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:5173'

  if (error || !code) {
    res.redirect(`${frontendUrl}/google-drive?error=auth_failed`)
    return
  }

  let userId: string
  let label: string
  let appId: string = 'default'
  try {
    const parsed = JSON.parse(stateStr as string)
    userId = parsed.userId
    label = parsed.label || 'My Drive'
    appId = parsed.app || 'default'
  } catch {
    res.redirect(`${frontendUrl}/google-drive?error=invalid_state`)
    return
  }

  const app = getGoogleApp(appId)

  try {
    const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code: code as string,
        client_id: app.clientId,
        client_secret: app.clientSecret,
        redirect_uri: app.redirectUri,
        grant_type: 'authorization_code',
      }),
    })

    const tokens: any = await tokenRes.json()
    if (tokens.error) throw new AppError(400, tokens.error_description || tokens.error)

    const expiresAt = new Date(Date.now() + (tokens.expires_in || 3600) * 1000)

    let email: string | null = null
    try {
      const userInfoRes = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${tokens.access_token}` },
      })
      const userInfo: any = await userInfoRes.json()
      email = userInfo.email || null
    } catch { /* ignore */ }

    if (!email) {
      try {
        const aboutRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=user', {
          headers: { Authorization: `Bearer ${tokens.access_token}` },
        })
        const about: any = await aboutRes.json()
        email = about?.user?.emailAddress || null
      } catch { /* ignore */ }
    }

    await prisma.googleDrive.create({
      data: {
        userId,
        accessToken: tokens.access_token,
        refreshToken: tokens.refresh_token || '',
        expiresAt,
        email,
        label,
        oauthApp: app.id,
      },
    })

    res.redirect(`${frontendUrl}/google-drive?success=true`)
  } catch (err) {
    res.redirect(`${frontendUrl}/google-drive?error=${encodeURIComponent((err as Error).message)}`)
  }
})

// ── List all drives ──
router.get('/drives', requireAuth, async (req: AuthRequest, res: Response) => {
  const drives = await prisma.googleDrive.findMany({
    where: { userId: req.userId! },
    select: { id: true, email: true, label: true, createdAt: true, oauthApp: true },
    orderBy: { createdAt: 'asc' },
  })

  const drivesWithStorage = await Promise.all(drives.map(async (d) => {
    try {
      const accessToken = await getAccessToken(d.id)
      const aboutRes = await fetch('https://www.googleapis.com/drive/v3/about?fields=storageQuota', {
        headers: { Authorization: `Bearer ${accessToken}` },
      })
      const about: any = await aboutRes.json()
      const q = about.storageQuota || {}
      return {
        ...d,
        appName: getGoogleApp(d.oauthApp || 'default').name,
        storageLimit: q.limit ? parseInt(q.limit, 10) : null,
        storageUsed: q.usageInDrive ? parseInt(q.usageInDrive, 10) : null,
        storageTrash: q.usageInDriveTrash ? parseInt(q.usageInDriveTrash, 10) : null,
      }
    } catch {
      return { ...d, appName: getGoogleApp(d.oauthApp || 'default').name, storageLimit: null, storageUsed: null, storageTrash: null }
    }
  }))

  res.json({ drives: drivesWithStorage })
})

// ── Status (backward compat: returns first drive) ──
router.get('/status', requireAuth, async (req: AuthRequest, res: Response) => {
  const drive = await prisma.googleDrive.findFirst({ where: { userId: req.userId! } })
  if (!drive) { res.json({ connected: false }); return }

  if (drive.expiresAt < new Date() && drive.refreshToken) {
    const refreshed = await refreshAccessToken(drive.refreshToken, getGoogleApp(drive.oauthApp || 'default'))
    if (refreshed) {
      await prisma.googleDrive.update({
        where: { id: drive.id },
        data: { accessToken: refreshed.access_token, expiresAt: new Date(Date.now() + refreshed.expires_in * 1000) },
      })
    }
  }

  const updated = await prisma.googleDrive.findFirst({ where: { userId: req.userId! } })
  const expired = (updated?.expiresAt || drive.expiresAt) < new Date()
  res.json({ connected: true, expired, email: updated?.email || drive.email })
})

// ── List available OAuth credential sets (no secrets) ──
router.get('/apps', requireAuth, async (_req: AuthRequest, res: Response) => {
  res.json({ apps: GOOGLE_APPS.map(a => ({ id: a.id, name: a.name })) })
})

// ── Disconnect specific drive ──
router.post('/disconnect/:driveId', requireAuth, async (req: AuthRequest, res: Response) => {
  const driveId = String(req.params.driveId)
  const drive = await prisma.googleDrive.findFirst({ where: { id: driveId, userId: req.userId! } })
  if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }
  await prisma.googleDrive.delete({ where: { id: drive.id } })
  res.json({ ok: true })
})

// ── Disconnect all drives ──
router.post('/disconnect', requireAuth, async (req: AuthRequest, res: Response) => {
  await prisma.googleDrive.deleteMany({ where: { userId: req.userId! } })
  res.json({ ok: true })
})

// ── Refresh specific drive ──
router.post('/refresh/:driveId', requireAuth, async (req: AuthRequest, res: Response) => {
  const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
  if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }
  if (!drive.refreshToken) { res.status(400).json({ error: 'No refresh token' }); return }

  const refreshed = await refreshAccessToken(drive.refreshToken, getGoogleApp(drive.oauthApp || 'default'))
  if (!refreshed) { res.status(400).json({ error: 'Failed to refresh token' }); return }

  await prisma.googleDrive.update({
    where: { id: drive.id },
    data: { accessToken: refreshed.access_token, expiresAt: new Date(Date.now() + refreshed.expires_in * 1000) },
  })
  res.json({ ok: true, expired: false })
})

// ── Browse files in a drive ──
router.get('/drive/:driveId/files', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const accessToken = await getAccessToken(drive.id)
    const folderId = (req.query.folderId as string) || 'root'

    const q = `'${folderId}' in parents and trashed = false`
    const fields = 'files(id,name,mimeType,size,modifiedTime,parents,webViewLink)'
    const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=${fields}&orderBy=name&pageSize=100`

    const result = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } })
    const data: any = await result.json()
    if (data.error) throw new Error(data.error.message)

    res.json({ files: data.files || [], folderId })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// ── Create folder in a drive ──
router.post('/drive/:driveId/folder', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const accessToken = await getAccessToken(drive.id)
    const { name, parentFolderId } = req.body as { name: string; parentFolderId?: string }

    const metadata: any = { name, mimeType: 'application/vnd.google-apps.folder' }
    if (parentFolderId) metadata.parents = [parentFolderId]

    const result = await fetch('https://www.googleapis.com/drive/v3/files', {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(metadata),
    })
    const data: any = await result.json()
    if (data.error) throw new Error(data.error.message)

    res.json({ ok: true, folder: data })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// ── Bulk public download links generator ──
interface PublicLinkEntry {
  location: string
  filename: string
  link: string
}

interface PublicLinksJob {
  id: string
  userId: string
  status: 'running' | 'done' | 'error'
  processed: number
  failed: number
  entries: PublicLinkEntry[]
  warnings: string[]
  error?: string
  createdAt: number
}

const publicLinksJobs = new Map<string, PublicLinksJob>()
const PUBLIC_LINKS_JOB_TTL_MS = 60 * 60 * 1000 // keep results for 1 hour

function cleanupPublicLinksJobs() {
  const now = Date.now()
  for (const [id, job] of publicLinksJobs) {
    if (now - job.createdAt > PUBLIC_LINKS_JOB_TTL_MS) publicLinksJobs.delete(id)
  }
}

async function runPublicLinksJob(job: PublicLinksJob, driveId: string, rootFolderId: string, basePath: string, extensions?: string[]) {
  const extSet = extensions && extensions.length ? new Set(extensions.map(e => e.toLowerCase().trim()).filter(Boolean)) : null

  async function shouldIncludeFile(file: any): Promise<boolean> {
    if (!extSet) return true
    const name = String(file.name || '')
    const dot = name.lastIndexOf('.')
    const ext = dot >= 0 ? name.slice(dot + 1).toLowerCase() : ''
    return extSet.has(ext)
  }
  try {
    async function listChildren(token: string, parentId: string): Promise<any[]> {
      const out: any[] = []
      let pageToken: string | undefined
      do {
        const q = `'${parentId}' in parents and trashed = false`
        const fields = 'nextPageToken,files(id,name,mimeType,size,permissions(role,type))'
        const url = `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent(fields)}&pageSize=200${pageToken ? `&pageToken=${pageToken}` : ''}`
        const r = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
        const data: any = await r.json()
        if (data.error) throw new Error(data.error.message)
        out.push(...(data.files || []))
        pageToken = data.nextPageToken
      } while (pageToken)
      return out
    }

    async function ensurePublic(token: string, file: any): Promise<boolean> {
      const isPublic = (file.permissions || []).some(
        (p: any) => p.type === 'anyone' && (p.role === 'reader' || p.role === 'writer')
      )
      if (isPublic) return true
      const r = await fetch(`https://www.googleapis.com/drive/v3/files/${file.id}/permissions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: 'reader', type: 'anyone', allowFileDiscovery: false }),
      })
      if (!r.ok) {
        const data: any = await r.json().catch(() => null)
        throw new Error(data?.error?.message || `Failed to share ${file.name}`)
      }
      return false
    }

    async function walk(parentId: string, path: string, depth: number) {
      if (depth > 20) {
        job.warnings.push(`${path}: max depth reached`)
        return
      }
      let children: any[]
      try {
        const token = await getAccessToken(driveId)
        children = await listChildren(token, parentId)
      } catch (err: any) {
        job.warnings.push(`${path}: ${err.message}`)
        return
      }
      for (const child of children) {
        cleanupPublicLinksJobs()
        const current = publicLinksJobs.get(job.id)
        if (!current) return // job evicted/expired
        if (child.mimeType === 'application/vnd.google-apps.folder') {
          await walk(child.id, `${path}/${child.name}`, depth + 1)
          continue
        }
        if (child.mimeType.startsWith('application/vnd.google-apps.')) continue // Google-native docs have no direct uc?download link
        const should = await shouldIncludeFile(child)
        if (!should) {
          const dot = String(child.name || '').lastIndexOf('.')
          const ext = dot >= 0 ? String(child.name || '').slice(dot + 1).toLowerCase() : '(none)'
          // eslint-disable-next-line no-console
          console.log(`[public-links] skipped ${child.name} (ext="${ext}")`)
          continue
        }
        try {
          const token = await getAccessToken(driveId)
          await ensurePublic(token, child)
          job.entries.push({
            location: path,
            filename: child.name,
            link: `https://drive.google.com/uc?export=download&id=${child.id}`,
          })
          // eslint-disable-next-line no-console
          console.log(`[public-links] included ${child.name} (mime=${child.mimeType})`)
        } catch (err: any) {
          job.failed++
          job.warnings.push(`${path}/${child.name}: ${err.message}`)
          // eslint-disable-next-line no-console
          console.log(`[public-links] FAILED ${child.name} (mime=${child.mimeType}): ${err.message}`)
        }
        job.processed++
      }
    }

    await walk(rootFolderId, basePath, 0)
    job.status = 'done'
  } catch (err: any) {
    job.status = 'error'
    job.error = err.message
  }
}

router.post('/drive/:driveId/public-links', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const { folderId, basePath, extensions } = req.body as { folderId?: string; basePath?: string; extensions?: string[] }
    const rootFolderId = folderId || 'root'

    let base = basePath && basePath.trim() ? basePath.trim() : ''
    if (!base) {
      try {
        const accessToken = await getAccessToken(drive.id)
        const metaRes = await fetch(`https://www.googleapis.com/drive/v3/files/${rootFolderId}?fields=name`, {
          headers: { Authorization: `Bearer ${accessToken}` },
        })
        const metaData: any = await metaRes.json()
        base = metaData.name || 'Drive'
      } catch {
        base = 'Drive'
      }
    }

    cleanupPublicLinksJobs()
    const job: PublicLinksJob = {
      id: randomBytes(12).toString('hex'),
      userId: req.userId!,
      status: 'running',
      processed: 0,
      failed: 0,
      entries: [],
      warnings: [],
      createdAt: Date.now(),
    }
    publicLinksJobs.set(job.id, job)

    void runPublicLinksJob(job, drive.id, rootFolderId, base, extensions)

    res.json({ ok: true, jobId: job.id })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

router.get('/public-links/:jobId', requireAuth, async (req: AuthRequest, res: Response) => {
  const job = publicLinksJobs.get(String(req.params.jobId))
  if (!job || job.userId !== req.userId) { res.status(404).json({ error: 'Job not found' }); return }
  res.json({
    status: job.status,
    processed: job.processed,
    failed: job.failed,
    entries: job.status === 'running' ? undefined : job.entries,
    warnings: job.status === 'running' ? undefined : job.warnings,
    error: job.error,
  })
})

// ── Upload file to a drive ──
router.post('/drive/:driveId/upload', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const accessToken = await getAccessToken(drive.id)
    const { fileName, mimeType, content, folderId } = req.body as {
      fileName: string; mimeType: string; content: string; folderId?: string
    }

    if (!fileName || !content) { res.status(400).json({ error: 'fileName and content are required' }); return }

    const result = await uploadToGoogleDrive(accessToken, fileName, mimeType || 'text/plain', content, folderId)
    res.json({ ok: true, file: result })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// ── Resumable upload: initiate session (supports large files up to TBs) ──
interface UploadSession {
  sessionUri: string
  userId: string
  driveId: string
  fileName: string
  size: number
  createdAt: number
}

const uploadSessions = new Map<string, UploadSession>()
const UPLOAD_SESSION_TTL_MS = 2 * 60 * 60 * 1000 // 2 hours

function cleanupUploadSessions() {
  const now = Date.now()
  for (const [token, session] of uploadSessions) {
    if (now - session.createdAt > UPLOAD_SESSION_TTL_MS) uploadSessions.delete(token)
  }
}

router.post('/drive/:driveId/upload/init', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const accessToken = await getAccessToken(drive.id)
    const { fileName, mimeType, parentFolderId, size } = req.body as {
      fileName?: string; mimeType?: string; parentFolderId?: string; size?: number
    }
    if (!fileName) { res.status(400).json({ error: 'fileName is required' }); return }

    const metadata: any = { name: fileName, mimeType: mimeType || 'application/octet-stream' }
    if (parentFolderId) metadata.parents = [parentFolderId]

    const fileSize = size && !Number.isNaN(size) ? Math.floor(size) : 0

    const initRes = await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': mimeType || 'application/octet-stream',
        'X-Upload-Content-Length': String(fileSize),
      },
      body: JSON.stringify(metadata),
    })

    if (!initRes.ok) {
      const errBody: any = await initRes.json().catch(() => ({}))
      throw new Error(errBody.error?.message || `Failed to start upload: ${initRes.status}`)
    }

    const sessionUri = initRes.headers.get('location')
    if (!sessionUri) throw new Error('No resumable session URI returned')

    cleanupUploadSessions()
    const uploadToken = randomBytes(24).toString('hex')
    uploadSessions.set(uploadToken, {
      sessionUri,
      userId: req.userId!,
      driveId: drive.id,
      fileName,
      size: fileSize,
      createdAt: Date.now(),
    })

    res.json({ uploadToken, fileName, size: fileSize })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

router.post('/drive/:driveId/upload/chunk', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const { uploadToken, data, offset } = req.body as { uploadToken?: string; data?: string; offset?: number }
    if (!uploadToken) { res.status(400).json({ error: 'uploadToken is required' }); return }

    const session = uploadSessions.get(uploadToken)
    if (!session || session.userId !== req.userId!) {
      res.json({ ok: false, expired: true, committed: null })
      return
    }

    const buf = Buffer.from(data || '', 'base64')
    const start = typeof offset === 'number' ? Math.floor(offset) : 0
    const end = start + buf.length - 1
    const contentRange = session.size === 0
      ? 'bytes */0'
      : `bytes ${start}-${end}/${session.size}`

    const chunkRes = await fetch(session.sessionUri, {
      method: 'PUT',
      headers: {
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(buf.length),
        'Content-Range': contentRange,
      },
      body: buf,
    })

    if (chunkRes.status === 200 || chunkRes.status === 201) {
      uploadSessions.delete(uploadToken)
      const file: any = await chunkRes.json().catch(() => ({}))
      res.json({ ok: true, done: true, file })
      return
    }

    if (chunkRes.status === 308) {
      const range = chunkRes.headers.get('range')
      let committed: number | null = null
      if (range) {
        const m = /bytes=0-(\d+)/.exec(range)
        if (m) committed = parseInt(m[1], 10) + 1
      }
      res.json({ ok: true, done: false, committed })
      return
    }

    if (chunkRes.status === 404 || chunkRes.status === 410) {
      uploadSessions.delete(uploadToken)
      res.json({ ok: false, expired: true, committed: null })
      return
    }

    const errText = await chunkRes.text().catch(() => '')
    res.json({ ok: false, committed: null, expired: false, error: `${chunkRes.status} ${errText}`.slice(0, 300) })
  } catch (err: any) {
    res.json({ ok: false, committed: null, expired: false, error: err.message })
  }
})

// ── Download file from a drive (accepts token via query param for browser downloads) ──
router.get('/drive/:driveId/download/:fileId', async (req: AuthRequest, res: Response) => {
  const token = (req.query.token as string) || (req.headers.authorization?.replace('Bearer ', '') || '')
  if (!token) { res.status(401).json({ error: 'Authentication required' }); return }
  try {
    const jwt = require('jsonwebtoken')
    const decoded = jwt.verify(token, process.env.JWT_SECRET!) as { userId: string }
    req.userId = decoded.userId
  } catch { res.status(401).json({ error: 'Invalid token' }); return }
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const accessToken = await getAccessToken(drive.id)
    const fileId = String(req.params.fileId)

    const metaRes = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=name,mimeType,size&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })
    const meta: any = await metaRes.json()
    if (meta.error) throw new Error(meta.error.message || JSON.stringify(meta.error))

    const result = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (!result.ok) {
      const errBody = await result.text().catch(() => '')
      throw new Error(`Download failed: ${result.status} ${result.statusText} ${errBody}`)
    }

    const contentType = result.headers.get('content-type') || 'application/octet-stream'
    const contentDisp = `attachment; filename="${(meta.name || 'file').replace(/[^a-zA-Z0-9._-]/g, '_')}"`
    res.setHeader('Content-Type', contentType)
    res.setHeader('Content-Disposition', contentDisp)
    if (meta.size) res.setHeader('Content-Length', meta.size)

    const reader = (result.body as any).getReader()
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      res.write(value)
    }
    res.end()
  } catch (err: any) {
    if (!res.headersSent) res.status(500).json({ error: err.message })
  }
})

// ── Generate shared public link ──
router.post('/drive/:driveId/file/:fileId/share', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const accessToken = await getAccessToken(drive.id)
    const { fileId } = req.params

    const permResult = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/permissions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ role: 'reader', type: 'anyone' }),
    })

    if (!permResult.ok) {
      const err: any = await permResult.json()
      throw new Error(err.error?.message || 'Failed to set sharing permission')
    }

    const fileResult = await fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?fields=webViewLink,webContentLink`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (!fileResult.ok) {
      const err: any = await fileResult.json()
      throw new Error(err.error?.message || 'Failed to fetch file link')
    }

    const fileData: any = await fileResult.json()
    res.json({ webViewLink: fileData.webViewLink, webContentLink: fileData.webContentLink })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

// ── Delete file from a drive ──
router.delete('/drive/:driveId/file/:fileId', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const drive = await prisma.googleDrive.findFirst({ where: { id: String(req.params.driveId), userId: req.userId! } })
    if (!drive) { res.status(404).json({ error: 'Drive not found' }); return }

    const accessToken = await getAccessToken(drive.id)
    const result = await fetch(`https://www.googleapis.com/drive/v3/files/${req.params.fileId}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (!result.ok) {
      const err: any = await result.json()
      throw new Error(err.error?.message || 'Delete failed')
    }
    res.json({ ok: true })
  } catch (err: any) {
    res.status(500).json({ error: err.message })
  }
})

export default router
