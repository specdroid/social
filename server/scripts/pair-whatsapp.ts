import makeWASocket, { useMultiFileAuthState, DisconnectReason } from '@whiskeysockets/baileys'
import QRCode from 'qrcode'
import path from 'path'
import fs from 'fs'

// Usage: npx tsx scripts/pair-whatsapp.ts <userId>
//
// IMPORTANT: the server stores per-user credentials in
// auth_info_baileys/<userId>/ — the exact same folder the running server reads
// from. Pairing into any other location leaves the server blind to these
// credentials. Run this with the userId of the account you want to pair, and
// make sure the server is NOT running while pairing (two sockets sharing one
// auth folder kick each other and can invalidate the session).

const userId = process.argv[2]
if (!userId) {
  console.error('Usage: npx tsx scripts/pair-whatsapp.ts <userId>')
  console.error('Find the userId in the users table of your database.')
  process.exit(1)
}

const AUTH_DIR = path.resolve(process.cwd(), '..', 'auth_info_baileys', userId)
const QR_FILE = path.resolve(process.cwd(), '..', `whatsapp-qr-${userId}.png`)

function clearDir(dir: string): void {
  if (!fs.existsSync(dir)) return
  for (const entry of fs.readdirSync(dir)) {
    const full = path.join(dir, entry)
    try {
      fs.rmSync(full, { recursive: true, force: true })
    } catch { /* skip locked */ }
  }
}

async function main() {
  fs.mkdirSync(AUTH_DIR, { recursive: true })

  // Delete stale credentials to force a fresh QR pairing
  clearDir(AUTH_DIR)
  console.log(`🗑️  Cleared old auth files in ${AUTH_DIR}, starting fresh...\n`)

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR)

  const sock = makeWASocket({
    auth: state,
    syncFullHistory: false,
    browser: ['Windows', 'Chrome', '131.0.6778'],
  })

  sock.ev.on('creds.update', saveCreds)

  sock.ev.on('connection.update', async (update) => {
    const { connection, lastDisconnect, qr } = update
    console.log('🔄 connection.update:', JSON.stringify({ connection, hasQr: !!qr, hasError: !!lastDisconnect }))

    if (qr) {
      console.log('\n=== SCAN THIS QR CODE WITH YOUR PHONE ===\n')
      const qrText = await QRCode.toString(qr, { type: 'terminal', small: true })
      console.log(qrText)
      await QRCode.toFile(QR_FILE, qr, { width: 400, margin: 2 })
      console.log(`\nQR code also saved to: ${QR_FILE}`)
      console.log('Open that file and scan it with WhatsApp on your phone.\n')
    }

    if (connection === 'open') {
      console.log('\n✅ WhatsApp connected successfully!')
      console.log(`Phone: ${sock.user?.id}`)
      console.log(`Session files saved in: ${AUTH_DIR}`)
      console.log('\nOn the VPS, make sure these files live in auth_info_baileys/' + userId + '/ (the per-user folder the server reads), then restart the server.')
      sock.end(new Error('Done'))
      process.exit(0)
    }

    if (connection === 'close') {
      const reason = (lastDisconnect?.error as any)?.output?.statusCode
      const errorMsg = (lastDisconnect?.error as any)?.message || ''
      console.log(`⚠️  Connection closed (reason: ${reason || 'unknown'}, error: ${errorMsg})`)
      if (reason === DisconnectReason.loggedOut) {
        console.error('❌ Phone number logged out from WhatsApp. Cannot continue.')
        process.exit(1)
      }
      if (reason === 405) {
        console.log('\n💡 Reason 405 usually means: too many linked devices or phone rejected the link.')
        console.log('👉 Check WhatsApp → Settings → Linked Devices on your phone.')
        console.log('   Remove old/unused devices and try again.\n')
      }
    }
  })

  console.log('🔗 Connecting to WhatsApp...')
}

main().catch((err) => {
  console.error('Fatal error:', err)
  process.exit(1)
})