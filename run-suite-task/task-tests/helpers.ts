import * as cp from 'child_process'
import * as fs from 'fs'
import * as os from 'os'
import * as path from 'path'
import * as ttm from 'azure-pipelines-task-lib/mock-test'

export const NODE_VERSIONS = [20, 24]
export const TASK_JSON = path.join(__dirname, '..', 'task.json')
export const RUN_TASK = path.join(__dirname, 'run-task.js')

// Starts one of the helper servers in its own process; resolves with its port.
export function startHelper (script:string, logFile:string): Promise<{port:number, child:cp.ChildProcess}> {
  return new Promise((resolve, reject) => {
    const child = cp.spawn(process.execPath, [path.join(__dirname, script), logFile], {stdio: ['ignore', 'pipe', 'inherit']})
    child.stdout!.on('data', (d:Buffer) => {
      const m = d.toString().match(/LISTENING (\d+)/)
      if (m) resolve({port: Number(m[1]), child})
    })
    child.on('error', reject)
    child.on('exit', (code) => reject(new Error(`${script} exited with ${code}`)))
  })
}

export function tempDir (prefix:string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export type Inputs = {[name:string]: string|undefined}

// Runs the compiled task on the given Node major with the given inputs and
// agent variables (environment variables, as the agent passes them).
export async function runTask (nodeVersion:number, inputs:Inputs, env:{[k:string]:string|undefined} = {}): Promise<ttm.MockTestRunner> {
  const saved:{[k:string]:string|undefined} = {}
  // Agent.TempDirectory: where the task lib writes .taskkey / proxy files
  // (otherwise the current directory, i.e. into the packaged folder)
  const all:{[k:string]:string|undefined} = {AGENT_TEMPDIRECTORY: tempDir('gi-agent-temp-'), ...env}
  Object.keys(inputs).forEach((name) => { all[`INPUT_${name.toUpperCase()}`] = inputs[name] })
  Object.keys(all).forEach((k) => {
    saved[k] = process.env[k]
    if (all[k] === undefined) delete process.env[k]
    else process.env[k] = all[k]
  })
  try {
    const runner = new ttm.MockTestRunner(RUN_TASK, TASK_JSON)
    await runner.runAsync(nodeVersion)
    return runner
  } finally {
    Object.keys(saved).forEach((k) => {
      if (saved[k] === undefined) delete process.env[k]
      else process.env[k] = saved[k]
    })
  }
}

// The key may only appear in the ##vso[task.setsecret] command, which the agent
// consumes to mask it everywhere else.
export function linesLeakingKey (stdout:string, stderr:string, key:string): string[] {
  return (stdout + '\n' + stderr).split(/\r?\n/)
    .filter((line) => line.indexOf(key) !== -1 && line.indexOf('##vso[task.setsecret]') !== 0)
}

export function nodeLine (stdout:string): string {
  const m = stdout.match(/\[run-task\] node (v\d+\.\d+\.\d+)/)
  return m ? m[1] : '(unknown)'
}
