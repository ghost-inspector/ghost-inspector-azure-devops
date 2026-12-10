// End-to-end runs of the compiled task, on Node 20 and Node 24, against a fake
// Ghost Inspector API (offline). The real-API version is real-api.test.ts.
import * as assert from 'assert'
import * as fs from 'fs'
import * as path from 'path'
import {} from 'mocha'
import {NODE_VERSIONS, startHelper, tempDir, runTask, linesLeakingKey, nodeLine} from './helpers'

const KEY = 'fake-api-key-0123456789'

describe('task (MockTestRunner, fake API)', function () {
  this.timeout(180000)
  let api:any
  let apiLog:string
  let apiUrl:string

  before(async function () {
    apiLog = path.join(tempDir('gi-fake-api-'), 'requests.log')
    fs.writeFileSync(apiLog, '')
    api = await startHelper('fake-api.js', apiLog)
    apiUrl = `http://127.0.0.1:${api.port}/v1`
  })

  after(function () {
    if (api) api.child.kill()
  })

  NODE_VERSIONS.forEach((node) => {
    describe(`on Node ${node}`, function () {
      it('succeeds for a passing suite, sends every input and writes the xUnit report', async function () {
        const out = tempDir('gi-results-')
        fs.writeFileSync(apiLog, '')
        const tr = await runTask(node, {
          apikey: KEY, suiteid: 'pass-suite', starturl: 'https://staging.example.test',
          parameters: '{"browser":"chrome","myVar":"some value"}', resultspath: out
        }, {GHOST_INSPECTOR_API_URL: apiUrl})
        assert.ok(nodeLine(tr.stdout).startsWith(`v${node}.`), `ran on ${nodeLine(tr.stdout)}`)
        assert.ok(tr.succeeded, `task succeeded\n${tr.stdout}\n${tr.stderr}`)
        assert.equal((tr.stdout.match(/Polling for suite results/g) || []).length, 2, 'polled while running, then got the result')
        assert.equal(tr.errorIssues.length, 0)
        const xml = fs.readFileSync(path.join(out, 'res-pass.xml'), 'utf8')
        assert.ok(xml.indexOf('<assembly name="res-pass"/>') !== -1, 'xUnit report written')
        const requests = fs.readFileSync(apiLog, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
        assert.deepEqual(requests[0], {method: 'POST', path: '/v1/suites/pass-suite/execute/', body: {
          browser: 'chrome', myVar: 'some value', immediate: 1, startUrl: 'https://staging.example.test'}})
        assert.deepEqual(linesLeakingKey(tr.stdout, tr.stderr, KEY), [])
      })

      it('polls every result of a data-source run and succeeds when all pass', async function () {
        const out = tempDir('gi-results-')
        const tr = await runTask(node, {apikey: KEY, suiteid: 'datasource-suite', resultspath: out}, {GHOST_INSPECTOR_API_URL: apiUrl})
        assert.ok(tr.succeeded, tr.stdout)
        assert.ok(fs.existsSync(path.join(out, 'res-pass.xml')))
        assert.ok(fs.existsSync(path.join(out, 'res-pass-2.xml')))
      })

      it('fails for a failing suite, still writing the xUnit report', async function () {
        const out = tempDir('gi-results-')
        const tr = await runTask(node, {apikey: KEY, suiteid: 'fail-suite', resultspath: out}, {GHOST_INSPECTOR_API_URL: apiUrl})
        assert.equal(tr.succeeded, false, tr.stdout)
        assert.ok(tr.stdout.indexOf('result=Failed;]Suite failed.') !== -1, tr.stdout)
        assert.ok(fs.existsSync(path.join(out, 'res-fail.xml')))
        assert.deepEqual(linesLeakingKey(tr.stdout, tr.stderr, KEY), [])
      })

      it('fails, without printing the API key, when the xUnit report cannot be fetched', async function () {
        const out = tempDir('gi-results-')
        const tr = await runTask(node, {apikey: KEY, suiteid: 'xunit-error-suite', resultspath: out}, {GHOST_INSPECTOR_API_URL: apiUrl})
        assert.equal(tr.succeeded, false)
        assert.ok(tr.stderr.indexOf('Unable to save xUnit report: Request failed with status code 500') !== -1, tr.stderr)
        assert.deepEqual(linesLeakingKey(tr.stdout, tr.stderr, KEY), [])
      })

      it('fails when the API returns an error (unknown suite)', async function () {
        const tr = await runTask(node, {apikey: KEY, suiteid: 'nope', resultspath: ''}, {GHOST_INSPECTOR_API_URL: apiUrl})
        assert.equal(tr.succeeded, false)
        assert.ok(tr.stderr.indexOf('Suite not found') !== -1, tr.stderr)
      })

      it('fails with a clear message for invalid parameters JSON', async function () {
        const tr = await runTask(node, {apikey: KEY, suiteid: 'pass-suite', parameters: '{not json'}, {GHOST_INSPECTOR_API_URL: apiUrl})
        assert.equal(tr.succeeded, false)
        assert.ok(tr.stdout.indexOf('Params must be JSON-decodable.') !== -1, tr.stdout)
      })

      it('fails when the required API key input is missing', async function () {
        const tr = await runTask(node, {apikey: undefined, suiteid: 'pass-suite'}, {GHOST_INSPECTOR_API_URL: apiUrl})
        assert.equal(tr.succeeded, false)
        assert.ok(tr.stdout.indexOf('apikey') !== -1, tr.stdout)
      })
    })
  })
})
