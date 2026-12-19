import {parentPort,workerData} from 'node:worker_threads'
import {validateOriginalExtension,originalExtensionScript} from './tavern-original-extension.js'

// Parse and project the publisher's bytes only. Never load them as a module.
parentPort.postMessage(originalExtensionScript(validateOriginalExtension(workerData)))
