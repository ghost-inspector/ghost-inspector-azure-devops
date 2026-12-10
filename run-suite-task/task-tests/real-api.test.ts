// Runs the compiled task on Node 20 and Node 24 against a REAL Ghost Inspector
// API. Skipped unless GI_TEST_API_KEY, GI_TEST_PASS_SUITE and GI_TEST_FAIL_SUITE
// are set. GHOST_INSPECTOR_API_URL selects a non-production API (optional).
import * as assert from 'assert'
import * as fs from 'fs'
import * as path from 'path'
import {} from 'mocha'
import {NODE_VERSIONS, startHelper, tempDir, runTask, linesLeakingKey, nodeLine} from './helpers'

const KEY = process.env.GI_TEST_API_KEY || ''
const PASS_SUITE = process.env.GI_TEST_PASS_SUITE || ''
const FAIL_SUITE = process.env.GI_TEST_FAIL_SUITE || ''
const API_URL = process.env.GHOST_INSPECTOR_API_URL || undefined

function resultIds (stdout:string): string[] {
  const m = stdout.match(/Got suite results: (.*)/)
  return m ? m[1].trim().split(', ') : []
}

describe('task (MockTestRunner, real Ghost Inspector API)', function () {
  this.timeout(600000)

  before(function () {
    if (!KEY || !PASS_SUITE || !FAIL_SUITE) this.skip()
    console.log(`      API: ${API_URL || 'https://api.ghostinspector.com/v1 (production)'}`)
  })

  NODE_VERSIONS.forEach((node) => {
    describe(`on Node ${node}`, function () {
      it('passing suite: task Succeeded and the xUnit report is written', async function () {
        const out = tempDir('gi-real-')
        const tr = await runTask(node, {apikey: KEY, suiteid: PASS_SUITE, resultspath: out}, {GHOST_INSPECTOR_API_URL: API_URL})
        const ids = resultIds(tr.stdout)
        console.log(`      ${nodeLine(tr.stdout)}: suite result ${ids.join(', ')}, succeeded=${tr.succeeded}`)
        assert.ok(nodeLine(tr.stdout).startsWith(`v${node}.`))
        assert.ok(tr.succeeded, tr.stdout + tr.stderr)
        assert.equal(ids.length, 1)
        const xml = fs.readFileSync(path.join(out, `${ids[0]}.xml`), 'utf8')
        assert.ok(/<(testsuites|testsuite|assemblies)/.test(xml), 'xUnit XML: ' + xml.slice(0, 200))
        assert.deepEqual(linesLeakingKey(tr.stdout, tr.stderr, KEY).length, 0, 'API key leaked')
      })

      it('failing suite: task Failed', async function () {
        const out = tempDir('gi-real-')
        const tr = await runTask(node, {apikey: KEY, suiteid: FAIL_SUITE, resultspath: out}, {GHOST_INSPECTOR_API_URL: API_URL})
        const ids = resultIds(tr.stdout)
        console.log(`      ${nodeLine(tr.stdout)}: suite result ${ids.join(', ')}, succeeded=${tr.succeeded}`)
        assert.ok(nodeLine(tr.stdout).startsWith(`v${node}.`))
        assert.equal(tr.succeeded, false)
        assert.ok(tr.stdout.indexOf('result=Failed;]Suite failed.') !== -1, tr.stdout)
        assert.ok(fs.existsSync(path.join(out, `${ids[0]}.xml`)), 'xUnit report written for the failed run too')
        assert.deepEqual(linesLeakingKey(tr.stdout, tr.stderr, KEY).length, 0, 'API key leaked')
      })
    })
  })

  describe('through the agent proxy (Agent.ProxyUrl with credentials), Node 24', function () {
    let proxy:any
    let proxyLog:string
    before(async function () {
      proxyLog = path.join(tempDir('gi-proxy-'), 'connects.log')
      fs.writeFileSync(proxyLog, '')
      proxy = await startHelper('recording-proxy.js', proxyLog)
    })
    after(function () { if (proxy) proxy.child.kill() })

    it('sends all API traffic through the agent proxy and passes', async function () {
      const out = tempDir('gi-real-')
      const tr = await runTask(24, {apikey: KEY, suiteid: PASS_SUITE, resultspath: out}, {
        GHOST_INSPECTOR_API_URL: API_URL,
        AGENT_PROXYURL: `http://127.0.0.1:${proxy.port}`,
        AGENT_PROXYUSERNAME: 'ci user',
        AGENT_PROXYPASSWORD: 'p@ss:w/rd#1'
      })
      const connects = fs.readFileSync(proxyLog, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l))
      const apiHost = new URL(API_URL || 'https://api.ghostinspector.com/v1').host
      console.log(`      proxy saw ${connects.length} CONNECT(s): ${Array.from(new Set(connects.map((c:any) => c.target))).join(', ')}`)
      assert.ok(tr.succeeded, tr.stdout + tr.stderr)
      assert.ok(tr.stdout.indexOf('Using the agent proxy settings') !== -1)
      assert.ok(connects.length >= 3, 'execute + poll + xUnit went through the proxy')
      connects.forEach((c:any) => {
        assert.equal(c.target, `${apiHost}:443`)
        assert.ok(c.authOk, 'proxy credentials sent correctly')
      })
      assert.deepEqual(linesLeakingKey(tr.stdout, tr.stderr, KEY).length, 0, 'API key leaked')
    })
  })
})
