import axios, {AxiosRequestConfig} from 'axios'
import fs from 'fs'
import {HttpsProxyAgent} from 'https-proxy-agent'

import {ExecuteSuiteRequest} from '../requests'

export const DEFAULT_API_BASE_URL = 'https://api.ghostinspector.com/v1'

// The Ghost Inspector API base URL. GHOST_INSPECTOR_API_URL is an undocumented
// override used to test the task against a non-production Ghost Inspector API.
export function getApiBaseUrl (): string {
  const override = (process.env.GHOST_INSPECTOR_API_URL || '').trim()
  return (override || DEFAULT_API_BASE_URL).replace(/\/+$/, '')
}

type AgentProxyConfiguration = {
  proxyUrl: string
  proxyUsername?: string
  proxyPassword?: string
} | null

// Builds http://user:pass@host:port from the agent proxy settings, with the
// credentials URL-encoded. Returns '' when the agent has no proxy for this URL.
export function getAgentProxyUrl (config:AgentProxyConfiguration): string {
  if (!config || !config.proxyUrl) {
    return ''
  }
  const url = new URL(config.proxyUrl)
  if (config.proxyUsername) {
    // https-proxy-agent decodeURIComponent()s these; the URL setters leave '%' as is
    url.username = encodeURIComponent(config.proxyUsername)
    url.password = encodeURIComponent(config.proxyPassword || '')
  }
  return url.toString()
}

export class Suite {

  suiteExecuteBaseUrl:string
  suiteResultsBaseUrl:string
  request:ExecuteSuiteRequest
  requestConfig:AxiosRequestConfig|undefined

  constructor (request:ExecuteSuiteRequest) {
    this.request = request
    const apiBaseUrl = getApiBaseUrl()
    this.suiteExecuteBaseUrl = `${apiBaseUrl}/suites`
    this.suiteResultsBaseUrl = `${apiBaseUrl}/suite-results`
    // route through the agent proxy when one is configured; otherwise leave
    // axios on its defaults
    this.requestConfig = request.proxyUrl
      ? {proxy: false, httpsAgent: new HttpsProxyAgent(request.proxyUrl)}
      : undefined
  }

  async sleep (time:number): Promise<any> {
    return new Promise(resolve => setTimeout(resolve, time))
  }

  getSuiteExecuteUrl (obscureKey:Boolean = false): string {
    const renderedKey = obscureKey ? '***' : this.request.apiKey
    return `${this.suiteExecuteBaseUrl}/${this.request.suiteId}/execute/?apiKey=${renderedKey}`
  }

  get body (): object {
    let params = this.request.params
    params.immediate = 1
    if (this.request.startUrl) {
      params.startUrl = this.request.startUrl
    }
    return params
  }

  async poll (suiteResultId:string): Promise<boolean> {
    const safeUrl = `${this.suiteResultsBaseUrl}/${suiteResultId}/?apiKey=`
    const resultsUrl = `${safeUrl}${this.request.apiKey}`
    await this.sleep(5000)

    console.log('Polling for suite results', `${safeUrl}***`)
    const results:any = await axios.get(resultsUrl, this.requestConfig)
    const status:boolean = results.data.data.passing

    if (status !== null) {
      console.log(`Got status, suiteResult ${suiteResultId} passing:`, status)
      return status
    } else {
      return this.poll(suiteResultId)
    }
  }

  async execute (): Promise<Array<any>>  {
    console.log('POSTing execute request with body', this.getSuiteExecuteUrl(true), this.body)
    const response = await axios.post(this.getSuiteExecuteUrl(), this.body, this.requestConfig)
    const body = response.data
    if (body.code !== 'SUCCESS') {
      console.error('Received error response: ', body.message)
      return []
    }

    // always return a list
    if (!Array.isArray(body.data)) {
      body.data = [body.data]
    }
    return body.data
  }

  async fetchAndWriteReport (id:string, destination:string): Promise<void> {
    console.log(`Fetching xUnit report for ${id}`)
    const reportUrl = `${this.suiteResultsBaseUrl}/${id}/xunit/?apiKey=${this.request.apiKey}`
    const report = (await axios.get(reportUrl, this.requestConfig)).data

    // write file
    await this.writeFile(`${destination}/${id}.xml`, report)
  }

  async writeFile(path:string, contents:string): Promise<void> {
    return fs.writeFileSync(path, contents)
  }
}
