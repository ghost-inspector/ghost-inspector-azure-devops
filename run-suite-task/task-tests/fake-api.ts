// A stand-in for the Ghost Inspector API, run as its own process (MockTestRunner
// uses spawnSync, which would block a server living in the test process).
// Prints "LISTENING <port>" and records every request to the file in argv[2].
import * as fs from 'fs'
import * as http from 'http'

const logFile = process.argv[2]
const API_KEY = 'fake-api-key-0123456789'
const polls:{[id:string]:number} = {}

function send (res:http.ServerResponse, status:number, body:any, type = 'application/json') {
  res.writeHead(status, {'Content-Type': type})
  res.end(type === 'application/json' ? JSON.stringify(body) : body)
}

const server = http.createServer((req, res) => {
  let raw = ''
  req.on('data', (chunk) => { raw += chunk })
  req.on('end', () => {
    const url = new URL(req.url || '/', 'http://localhost')
    fs.appendFileSync(logFile, JSON.stringify({method: req.method, path: url.pathname, body: raw ? JSON.parse(raw) : null}) + '\n')
    if (url.searchParams.get('apiKey') !== API_KEY) {
      return send(res, 200, {code: 'ERROR', errorType: 'AUTHENTICATION_ERROR', message: 'API key or access token is invalid'})
    }
    let m = url.pathname.match(/^\/v1\/suites\/([^/]+)\/execute\/$/)
    if (m && req.method === 'POST') {
      const suite = m[1]
      // every run starts with a "still running" poll
      Object.keys(polls).forEach((id) => { delete polls[id] })
      if (suite === 'pass-suite') return send(res, 200, {code: 'SUCCESS', data: {_id: 'res-pass', passing: null}})
      if (suite === 'fail-suite') return send(res, 200, {code: 'SUCCESS', data: {_id: 'res-fail', passing: null}})
      if (suite === 'xunit-error-suite') return send(res, 200, {code: 'SUCCESS', data: {_id: 'res-xunit-error', passing: null}})
      if (suite === 'datasource-suite') return send(res, 200, {code: 'SUCCESS', data: [{_id: 'res-pass', passing: null}, {_id: 'res-pass-2', passing: null}]})
      return send(res, 200, {code: 'ERROR', message: 'Suite not found'})
    }
    m = url.pathname.match(/^\/v1\/suite-results\/([^/]+)\/xunit\/$/)
    if (m && m[1] === 'res-xunit-error') {
      return send(res, 500, {code: 'ERROR', message: 'xunit failed'})
    }
    if (m) {
      return send(res, 200, `<?xml version="1.0" encoding="UTF-8"?><assemblies><assembly name="${m[1]}"/></assemblies>`, 'application/xml')
    }
    m = url.pathname.match(/^\/v1\/suite-results\/([^/]+)\/$/)
    if (m) {
      const id = m[1]
      polls[id] = (polls[id] || 0) + 1
      // first poll: still running
      const passing = polls[id] < 2 ? null : id !== 'res-fail'
      return send(res, 200, {code: 'SUCCESS', data: {_id: id, passing}})
    }
    send(res, 404, {code: 'ERROR', message: 'not found'})
  })
})

server.listen(0, '127.0.0.1', () => {
  const address:any = server.address()
  console.log(`LISTENING ${address.port}`)
})
