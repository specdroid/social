// Minimal reproduction of the QR generation path in UserWhatsAppManager.init().
// Uses an empty auth dir (fresh pairing, no account credentials involved) and
// the exact makeWASocket options the manager uses. Logs every connection.update.
const makeWASocket = require('@whiskeysockets/baileys').default
const { useMultiFileAuthState } = require('@whiskeysockets/baileys')
const path = require('path')
const fs = require('fs')
const os = require('os')

const authDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-qr-test-'))

async function main() {
  console.log('auth dir:', authDir)
  console.log('files before:', fs.readdirSync(authDir))

  const { state, saveCreds } = await useMultiFileAuthState(authDir)
  console.log('creds at start:', JSON.stringify({ me: state.creds.me, registered: state.creds.registered }))

  const sock = makeWASocket({
    auth: state,
    syncFullHistory: false,
    browser: ['Windows', 'Chrome', '131.0.6778'],
    markOnlineOnConnect: false,
    enableAutoSessionRecreation: false,
    enableRecentMessageCache: false,
    keepAliveIntervalMs: 30000,
    connectTimeoutMs: 30000,
  })
  sock.ev.on('creds.update', saveCreds)

  const timer = setTimeout(() => {
    console.log('RESULT: TIMEOUT — no qr, no close, no open after 45s (connection hung)')
    process.exit(2)
  }, 45000)

  sock.ev.on('connection.update', (update) => {
    const { connection, lastDisconnect, qr } = update
    if (qr) {
      console.log('RESULT: QR GENERATED — WhatsApp is offering pairing from this IP.')
      console.log('qr prefix:', qr.slice(0, 24))
      clearTimeout(timer)
      process.exit(0)
    }
    if (connection) console.log('connection:', connection)
    if (lastDisconnect) {
      const err = lastDisconnect.error
      console.log('lastDisconnect:', JSON.stringify({
        statusCode: err?.output?.statusCode,
        message: err?.message,
        data: err?.data ? JSON.stringify(err.data).slice(0, 300) : undefined,
      }))
    }
    if (connection === 'open') {
      console.log('RESULT: OPEN (unexpected for fresh pairing)')
      clearTimeout(timer)
      process.exit(0)
    }
    if (connection === 'close') {
      console.log('RESULT: CLOSED before any QR — WhatsApp rejected the connection from this IP.')
      clearTimeout(timer)
      process.exit(1)
    }
  })

  sock.ev.on('error', (err) => console.log('socket error:', err?.message))
}

main().catch((err) => {
  console.error('FATAL:', err)
  process.exit(3)
})