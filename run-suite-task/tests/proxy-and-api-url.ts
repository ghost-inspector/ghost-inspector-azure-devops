import * as assert from 'assert'
import {} from 'mocha'
import * as sinon from 'sinon'
import axios from 'axios'
import {HttpsProxyAgent} from 'https-proxy-agent'

import {ExecuteSuiteRequest as Request} from '../ghost-inspector/requests'
import {Suite as Service, getApiBaseUrl, getAgentProxyUrl, DEFAULT_API_BASE_URL} from '../ghost-inspector/services'

describe('services: API base URL', function () {
  const saved = process.env.GHOST_INSPECTOR_API_URL

  afterEach(function () {
    if (saved === undefined) {
      delete process.env.GHOST_INSPECTOR_API_URL
    } else {
      process.env.GHOST_INSPECTOR_API_URL = saved
    }
  })

  it('defaults to the production Ghost Inspector API', function () {
    delete process.env.GHOST_INSPECTOR_API_URL
    assert.equal(getApiBaseUrl(), 'https://api.ghostinspector.com/v1')
    assert.equal(DEFAULT_API_BASE_URL, 'https://api.ghostinspector.com/v1')
  })

  it('ignores a blank override', function () {
    process.env.GHOST_INSPECTOR_API_URL = '   '
    assert.equal(getApiBaseUrl(), 'https://api.ghostinspector.com/v1')
  })

  it('uses GHOST_INSPECTOR_API_URL, without a trailing slash', function () {
    process.env.GHOST_INSPECTOR_API_URL = 'https://api.example.test/v1/'
    assert.equal(getApiBaseUrl(), 'https://api.example.test/v1')
    const service = new Service(new Request('k', 's', '', null))
    assert.equal(service.getSuiteExecuteUrl(true), 'https://api.example.test/v1/suites/s/execute/?apiKey=***')
    assert.equal(service.suiteResultsBaseUrl, 'https://api.example.test/v1/suite-results')
  })
})

describe('services: agent proxy', function () {
  beforeEach(function () {
    this.sandbox = sinon.createSandbox()
  })

  afterEach(function () {
    this.sandbox.restore()
  })

  it('returns no proxy when the agent has none', function () {
    assert.equal(getAgentProxyUrl(null), '')
    assert.equal(getAgentProxyUrl({proxyUrl: ''}), '')
  })

  it('uses the agent proxy URL as-is when there are no credentials', function () {
    assert.equal(getAgentProxyUrl({proxyUrl: 'http://proxy.corp:8080'}), 'http://proxy.corp:8080/')
  })

  it('adds URL-encoded credentials', function () {
    const url = getAgentProxyUrl({proxyUrl: 'http://proxy.corp:8080', proxyUsername: 'DOMAIN\\ci user', proxyPassword: 'p@ss:w/rd#1'})
    const parsed = new URL(url)
    assert.equal(parsed.host, 'proxy.corp:8080')
    assert.equal(decodeURIComponent(parsed.username), 'DOMAIN\\ci user')
    assert.equal(decodeURIComponent(parsed.password), 'p@ss:w/rd#1')
  })

  it('keeps a % in the credentials (https-proxy-agent decodes them)', function () {
    const url = getAgentProxyUrl({proxyUrl: 'http://proxy.corp:8080', proxyUsername: 'u%41', proxyPassword: '50%off'})
    const agent:any = new HttpsProxyAgent(url)
    // what https-proxy-agent puts in the Proxy-Authorization header
    assert.equal(decodeURIComponent(agent.proxy.username), 'u%41')
    assert.equal(decodeURIComponent(agent.proxy.password), '50%off')
  })

  it('leaves axios on its defaults when there is no agent proxy', function () {
    const service = new Service(new Request('k', 's', '', null))
    assert.strictEqual(service.requestConfig, undefined)
  })

  it('sends every API request through the agent proxy when one is set', async function () {
    const request = new Request('some-apikey', 'some-suiteId', '', null, '/some/path')
    request.proxyUrl = 'http://proxy.corp:8080/'
    const service = new Service(request)

    const config:any = service.requestConfig
    assert.strictEqual(config.proxy, false, 'axios env proxy handling switched off')
    assert.ok(config.httpsAgent instanceof HttpsProxyAgent, 'https agent is an HttpsProxyAgent')
    assert.equal(config.httpsAgent.proxy.href, 'http://proxy.corp:8080/')

    const post = this.sandbox.stub(axios, 'post').resolves({data: {code: 'SUCCESS', data: {_id: 'r1'}}})
    const get = this.sandbox.stub(axios, 'get')
    get.onFirstCall().resolves({data: {data: {passing: true}}})
    get.onSecondCall().resolves({data: '<xml/>'})
    this.sandbox.stub(Service.prototype, 'sleep').resolves()
    this.sandbox.stub(Service.prototype, 'writeFile').resolves()

    await service.execute()
    await service.poll('r1')
    await service.fetchAndWriteReport('r1', '/some/path')

    assert.strictEqual(post.args[0][2], config, 'execute uses the proxy config')
    assert.strictEqual(get.args[0][1], config, 'poll uses the proxy config')
    assert.strictEqual(get.args[1][1], config, 'xUnit download uses the proxy config')
  })
})

describe('services: API key never logged', function () {
  beforeEach(function () {
    this.sandbox = sinon.createSandbox()
  })

  afterEach(function () {
    this.sandbox.restore()
  })

  it('obscures the key in the execute and poll log lines', async function () {
    const logged:string[] = []
    this.sandbox.stub(console, 'log').callsFake((...args:any[]) => { logged.push(args.map(a => typeof a === 'string' ? a : JSON.stringify(a)).join(' ')) })
    this.sandbox.stub(axios, 'post').resolves({data: {code: 'SUCCESS', data: [{_id: 'r1'}]}})
    this.sandbox.stub(axios, 'get').resolves({data: {data: {passing: false}}})
    this.sandbox.stub(Service.prototype, 'sleep').resolves()

    const service = new Service(new Request('SECRET-KEY-123', 'suite', 'https://x.test', '{"a":1}'))
    await service.execute()
    const status = await service.poll('r1')
    assert.strictEqual(status, false)
    assert.ok(logged.length >= 2, 'something was logged')
    logged.forEach((line) => assert.ok(line.indexOf('SECRET-KEY-123') === -1, `key leaked in: ${line}`))
  })
})
