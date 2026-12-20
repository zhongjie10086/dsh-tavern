import {parentPort,workerData} from 'node:worker_threads'
import {validateOriginalExtension,originalExtensionScript} from './tavern-original-extension.js'
import {projectTavernHelperSource} from './tavern-host-script-projection.js'
import {analyzeMvuInitialization} from './mvu-companion-plan.js'

// Parse and project text only. Never load a publisher's bytes as a module.
if(Array.isArray(workerData)){
 parentPort.postMessage(workerData.map(({id,source})=>{
  const diagnostics=[]
  let content
  try{content=projectTavernHelperSource(source,id,diagnostics)}
  catch{return null} // The live reader reports the error with the current name.
  return {content,diagnostics,plan:analyzeMvuInitialization(content)}
 }))
}else{
 const script=originalExtensionScript(validateOriginalExtension(workerData))
 parentPort.postMessage({script,plan:analyzeMvuInitialization(script.content)})
}
