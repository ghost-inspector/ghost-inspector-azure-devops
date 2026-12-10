import * as task from 'azure-pipelines-task-lib/task'
import {ExecuteSuite, ExecuteSuiteRequest as Request} from './ghost-inspector'
import {getApiBaseUrl, getAgentProxyUrl} from './ghost-inspector/services'

// task.getInput() writes "<name>=<value>" as a debug line before the value can
// be marked secret, so the API key is read with that debug output paused.
// This relies on getInput() calling the module's exported debug(); the
// task-tests (linesLeakingKey) fail if a task-lib update breaks that.
function getSecretInput (name:string): string {
  const lib:any = task
  const debug = lib.debug
  lib.debug = () => {}
  try {
    return task.getInput(name, true) as string
  } finally {
    lib.debug = debug
  }
}

async function main() {
  try {
    const apiKey = getSecretInput('apikey')
    // mask the API key in every log line the agent prints from here on
    task.setSecret(apiKey)

    const request = new Request(
      apiKey,
      task.getInput('suiteid', true) as string,
      task.getInput('starturl', false),
      task.getInput('parameters', false) || null,
      task.getInput('resultspath', false)
    )

    // honour the agent's proxy settings (Agent.ProxyUrl and friends)
    request.proxyUrl = getAgentProxyUrl(task.getHttpProxyConfiguration(getApiBaseUrl()))
    if (request.proxyUrl) {
      console.log('Using the agent proxy settings for Ghost Inspector API requests.')
    }

    const result:boolean = await ExecuteSuite(request)

    if (result) {
      task.setResult(task.TaskResult.Succeeded, '')
    } else {
      task.setResult(task.TaskResult.Failed, 'Suite failed.')
    }

  } catch (error) {
    console.error(`Task failed with an error: ${error}`)
    task.setResult(task.TaskResult.Failed, `${error}`)
  }
}

main()
