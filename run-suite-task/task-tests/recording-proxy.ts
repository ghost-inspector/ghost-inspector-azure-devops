// A minimal HTTPS (CONNECT) proxy used to prove the task honours the agent
// proxy settings. It requires Proxy-Authorization for user "ci user" /
// password "p@ss:w/rd#1", records each CONNECT target to argv[2], and either
// connects directly or chains through the upstream proxy in HTTPS_PROXY.
import * as fs from 'fs'
import * as http from 'http'
import * as net from 'net'

const logFile = process.argv[2]
const expectedAuth = 'Basic ' + Buffer.from('ci user:p@ss:w/rd#1').toString('base64')
const upstream = process.env.HTTPS_PROXY || process.env.https_proxy || ''

const server = http.createServer((req, res) => { res.writeHead(405); res.end() })
server.on('connect', (req:http.IncomingMessage, client:net.Socket, head:Buffer) => {
  const authOk = req.headers['proxy-authorization'] === expectedAuth
  fs.appendFileSync(logFile, JSON.stringify({target: req.url, authOk}) + '\n')
  if (!authOk) {
    client.end('HTTP/1.1 407 Proxy Authentication Required\r\n\r\n')
    return
  }
  const [host, port] = (req.url || '').split(':')
  if (upstream) {
    const up = new URL(upstream)
    const sock = net.connect(Number(up.port), up.hostname, () => {
      sock.write(`CONNECT ${req.url} HTTP/1.1\r\nHost: ${req.url}\r\n\r\n`)
    })
    let buf = Buffer.alloc(0)
    const onData = (d:Buffer) => {
      buf = Buffer.concat([buf, d])
      const end = buf.indexOf('\r\n\r\n')
      if (end === -1) return
      sock.removeListener('data', onData)
      if (!/^HTTP\/1\.[01] 200/.test(buf.toString('latin1', 0, end))) { client.end('HTTP/1.1 502 Bad Gateway\r\n\r\n'); sock.end(); return }
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      const rest = buf.subarray(end + 4)
      if (rest.length) client.write(rest)
      if (head.length) sock.write(head)
      sock.pipe(client); client.pipe(sock)
    }
    sock.on('data', onData)
    sock.on('error', () => client.destroy())
    client.on('error', () => sock.destroy())
  } else {
    const sock = net.connect(Number(port) || 443, host, () => {
      client.write('HTTP/1.1 200 Connection Established\r\n\r\n')
      if (head.length) sock.write(head)
      sock.pipe(client); client.pipe(sock)
    })
    sock.on('error', () => client.destroy())
    client.on('error', () => sock.destroy())
  }
})
server.listen(0, '127.0.0.1', () => {
  const address:any = server.address()
  console.log(`LISTENING ${address.port}`)
})
