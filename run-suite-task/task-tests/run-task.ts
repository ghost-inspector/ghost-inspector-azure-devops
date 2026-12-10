// Runs the compiled task (../index.js) the way the agent does: inputs arrive as
// INPUT_* environment variables and the REAL azure-pipelines-task-lib is used
// (noMockTask), so nothing in the task is stubbed.
import * as path from 'path'
import {TaskMockRunner} from 'azure-pipelines-task-lib/mock-run'

console.log(`[run-task] node ${process.version}`)
const runner = new TaskMockRunner(path.join(__dirname, '..', 'index.js'))
runner.run(true)
