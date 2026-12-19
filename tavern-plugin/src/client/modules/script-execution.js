		// The execution owner holds the lease, signal subscription and sandbox as one lifetime.
		// A new session (including A -> B -> A) gets a distinct lease identity.
		function createTavernScriptExecutionModule(options) {
			const hostWindow = options && options.window || window;
			const hostDocument=options?.document||hostWindow.document;
			const invoke = options && options.rpc || rpc;
			const signals = options && options.signals || tavernSessionSignals;
			const invalidate = options && options.invalidate || function (sessionId) { liveTavernView.invalidate(sessionId); };
			const createRuntime = options && options.createRuntime || createTavernHelperScriptRuntime;
			const requestTimeoutMs = Math.max(100, Number(options && (options.requestTimeoutMs || options.pollRequestTimeoutMs)) || 15000);
			const startHeartbeat = options && options.startHeartbeat || (typeof hostWindow.setInterval === "function" ? function (run, delay) { return hostWindow.setInterval(run, delay); } : null);
			const stopHeartbeat = options && options.stopHeartbeat || (typeof hostWindow.clearInterval === "function" ? function (timer) { hostWindow.clearInterval(timer); } : function () {});
			const heartbeatIntervalMs = Math.max(1000, Number(options && options.heartbeatIntervalMs) || 5000);
			let runtime = null;
			let lease = null;
			let workStop = null;
				let heartbeatTimer = null;
				let claimRetryTimer = null;
			let releaseBarrier = Promise.resolve();
            const drainingLeases=new Set(),pendingReleases=new Map(),spReleaseBarriers=new Map();
            const monotonicNow=()=>hostWindow.performance?.now?.()??Date.now();
			let releasesPending = 0;
			let claimBusy = null;
			let heartbeatBusy=null,visibilityListening=false;
			function onVisibility(){if(hostDocument?.visibilityState==='visible'&&lease){claimRetryCount=0;void heartbeat();void claimWork();}}
			let claimRequested = false;
			let claimRetryCount = 0;
			let active = false, blockedByOtherWindow = false;
            function ownership(blocked){if(blockedByOtherWindow===blocked)return;blockedByOtherWindow=blocked;options?.onOwnershipChange?.(blocked);}
			let input = null,drainNoticeOwner=null;
            const displayedQueue = createTavernDisplayedMessageQueue(error=>tavernErrorHub.report('正文显示改写',error));
            function publishDrainFailure(entry,superseded=false){if(input&&input.sessionId!==entry.lease.sessionId)return;drainNoticeOwner=entry.lease;options?.onInitializationState?.({sessionId:entry.lease.sessionId,phase:"failed",total:1,pending:0,failed:1,spDrainError:entry.error,...(superseded?{spDrainSuperseded:true}:{})});}

			function inactiveView(view) {
				return Object.assign({}, view || {}, { tavernHelperScripts: [], tavernMvuRuntime: null });
			}
			function hasScriptRuntime(view) {
				return Boolean(
					(Array.isArray(view && view.tavernHelperScripts) && view.tavernHelperScripts.length > 0)
					|| (view && view.tavernMvuRuntime && ["official", "card"].includes(view.tavernMvuRuntime.owner))
				);
			}
            function releaseLease(previousLease) {
                if (!previousLease || !previousLease.sessionId || drainingLeases.has(previousLease)) return Promise.resolve();
                releasesPending++;
                const request=Promise.resolve(invoke("releaseTavernHelperRuntime",{runtimeId:previousLease.id},previousLease.sessionId,{keepalive:true})).catch(()=>{}).finally(()=>{releasesPending--;});
                releaseBarrier=Promise.all([releaseBarrier,request]).then(()=>{});return request;
            }
            function retireOriginal(previousLease,previousRuntime,failure,unloadRequest){
                const existing=pendingReleases.get(previousLease);if(existing)return existing.attempt;
                drainingLeases.add(previousLease);
                let finishBarrier;const barrier=new Promise(resolve=>{finishBarrier=resolve;});spReleaseBarriers.set(previousLease.sessionId,barrier);
                const entry={lease:previousLease,runtime:previousRuntime,error:'',timer:null,attempt:null,heartbeat:null,pending:new Set()};pendingReleases.set(previousLease,entry);
                const keep=()=>Promise.resolve(invoke('heartbeatTavernScriptRuntime',{runtimeId:previousLease.id,leaseProtocol:2,ready:false},previousLease.sessionId)).catch(()=>{});
                if(startHeartbeat)entry.heartbeat=startHeartbeat(keep,heartbeatIntervalMs);
                const fence=error=>{
                    previousLease.quarantined=true;delete previousLease.recoveryToken;entry.error=String(error?.message||error);
                    void Promise.resolve(invoke('quarantineTavernHelperRuntime',{runtimeId:previousLease.id,error:entry.error},previousLease.sessionId)).catch(()=>{});
                    publishDrainFailure(entry);
                };
                entry.retry=async(recovery={})=>{
                    await Promise.resolve();
                    if(entry.terminal)return Promise.resolve({released:false,superseded:true,drainError:entry.error});if(entry.running)return entry.attempt;if(entry.pending.size)return Promise.resolve({released:false,drainError:'SP 上次保存尚未退出，未启动重叠重试'});entry.running=true;
                    const retry=Boolean(entry.error),budget=Math.min(91000,Math.max(1,Number(recovery.timeoutMs)||Number(options?.drainTimeoutMs)||91000));
                    const deadline=retry?monotonicNow()+budget:Math.min(previousLease.workDeadline||Infinity,monotonicNow()+budget);
                    const recoveryToken=retry?String(recovery.recoveryToken||hostWindow.crypto?.randomUUID?.()||('sp-recovery-'+Math.random())):'';
                    if(retry){previousLease.recoveryToken=recoveryToken;previousLease.recoveryDeadline=deadline;}
                    const timed=work=>new Promise((resolve,reject)=>{const remaining=deadline-monotonicNow();if(remaining<=0){reject(new Error('SP 原包保存超时；未保存内容与执行权已保留，请重试保存'));return;}const timer=hostWindow.setTimeout(()=>reject(new Error('SP 原包保存超时；未保存内容与执行权已保留，请重试保存')),remaining);const pending=Promise.resolve().then(work);entry.pending.add(pending);pending.then(resolve,reject).finally(()=>{entry.pending.delete(pending);hostWindow.clearTimeout(timer);});});
                    entry.attempt=(async()=>{
                        try{
                            if(retry)await timed(()=>previousLease.idle);
                            const reserved=await timed(()=>!retry&&unloadRequest?unloadRequest:invoke('reserveTavernHelperRuntime',{runtimeId:previousLease.id,durationMs:Math.max(1,deadline-monotonicNow()),retry,recoveryToken},previousLease.sessionId));
                            if(reserved?.unloadResolved===true){entry.saved=true;previousRuntime.dispose();if(entry.heartbeat!==null)stopHeartbeat(entry.heartbeat);pendingReleases.delete(previousLease);drainingLeases.delete(previousLease);if(spReleaseBarriers.get(previousLease.sessionId)===barrier)spReleaseBarriers.delete(previousLease.sessionId);finishBarrier();return {released:true,unloadResolved:true};}
                            if(reserved?.reserved!==true&&!reserved?.superseded&&!(reserved?.released&&entry.saved))throw new Error('SP 原包保存租约未获确认，未保存内容已保留');
                            if(reserved?.superseded){
                                // A new lifecycle already fenced all old writes. Never replay
                                // persistence under that obsolete identity or block its successor.
                                entry.terminal=true;previousLease.quarantined=true;delete previousLease.recoveryToken;entry.error='SP 保存期间剧情版本已变化；旧实例已隔离，请检查恢复记录';
                                if(entry.heartbeat!==null)stopHeartbeat(entry.heartbeat);drainingLeases.delete(previousLease);
                                if(spReleaseBarriers.get(previousLease.sessionId)===barrier)spReleaseBarriers.delete(previousLease.sessionId);finishBarrier();
                                void Promise.resolve(invoke('quarantineTavernHelperRuntime',{runtimeId:previousLease.id,error:entry.error},previousLease.sessionId)).catch(()=>{});
                                // Retain the quarantined realm as recovery evidence; it has no
                                // authority to write and explicit retry cannot replay its work.
                                publishDrainFailure(entry,true);
                                return {released:false,superseded:true,drainError:entry.error};
                            }
                            await timed(()=>previousLease.idle);
                            if(!entry.saved){await timed(()=>previousRuntime.drain({retry,...(recoveryToken?{recoveryToken}:{})}));entry.saved=true;}
                            if(!reserved?.released)await timed(()=>invoke('releaseTavernHelperRuntime',{runtimeId:previousLease.id},previousLease.sessionId,{keepalive:true}));
                            previousRuntime.dispose();if(entry.heartbeat!==null)stopHeartbeat(entry.heartbeat);
                            pendingReleases.delete(previousLease);drainingLeases.delete(previousLease);if(spReleaseBarriers.get(previousLease.sessionId)===barrier)spReleaseBarriers.delete(previousLease.sessionId);finishBarrier();
                            if(drainNoticeOwner===previousLease&&(!input||input.sessionId===previousLease.sessionId)){drainNoticeOwner=null;options?.onInitializationState?.(null);}return {released:true};
                        }catch(error){fence(error);return {released:false,drainError:entry.error};}
                        finally{entry.running=false;}
                    })();return entry.attempt;
                };
                if(failure){fence(failure);return Promise.resolve({released:false,drainError:entry.error});}
                return entry.retry();
            }
			function dispose({quarantineError,idlePagehide=false}={}) {
				const previousLease = lease,previousRuntime=runtime;
                const displayJobs=displayedQueue.clear();
                for(const job of displayJobs)void Promise.resolve(invoke('cancelTavernDisplayedMessage',{eventId:job.packet.eventId,runtimeId:previousLease?.id},job.packet.sessionId)).catch(error=>console.warn('正文显示取消失败',error));
                let drain;
                if(previousLease&&(previousRuntime?.inspect().localScriptIds||previousRuntime?.inspect().scriptIds)?.includes('extension-sp-database')){
                    let unloadRequest;
                    if(idlePagehide&&!quarantineError&&options?.background!==true&&previousLease.unloadAccess&&!previousLease.workDeadline&&!previousLease.displayExecuting&&!pendingReleases.size){
                        const hostIdle=previousRuntime.prepareUnload?.()===true;
                        // Authenticated parent intent starts synchronously. The SP's
                        // independent positive vote alone cannot release this owner.
                        try{unloadRequest=Promise.resolve(invoke('reserveTavernHelperRuntime',{runtimeId:previousLease.id,kind:'unloading',unloadId:previousLease.unloadAccess.unloadId,hostIdle,durationMs:91000},previousLease.sessionId,{keepalive:true}));}catch(error){unloadRequest=Promise.reject(error);}
                    }
                    drain=retireOriginal(previousLease,previousRuntime,quarantineError,unloadRequest);
                }
                else if(previousLease?.displayExecuting){
                    drainingLeases.add(previousLease);
                    const detached=previousRuntime.dispose();
                    drain=Promise.all([previousLease.idle,detached]).finally(()=>{drainingLeases.delete(previousLease);return releaseLease(previousLease);});
                }
				lease = null;
				if(visibilityListening){hostDocument.removeEventListener('visibilitychange',onVisibility);hostDocument.removeEventListener('resume',onVisibility);visibilityListening=false;}
				input = null;
				active = false; ownership(false);
					claimRequested = false;
					claimRetryCount = 0;
					if (claimRetryTimer !== null) hostWindow.clearTimeout(claimRetryTimer);
					claimRetryTimer = null;
				if (workStop) workStop();
				workStop = null;
				if (heartbeatTimer !== null) stopHeartbeat(heartbeatTimer);
				heartbeatTimer = null;
				if (runtime&&!drain){const detached=runtime.dispose();if(previousLease&&detached)drain=Promise.resolve(detached).then(()=>releaseLease(previousLease));}
				runtime = null;
				if (options && options.onMvuLoadState) options.onMvuLoadState(null);
                if(!quarantineError)options?.onInitializationState?.(null);
				return drain||releaseLease(previousLease);
			}
			function resetRuntime() {
				const previous = input;
				if (!previous) return;
				dispose();
				invalidate(previous.sessionId);
				sync(previous.sessionId, previous.view);
			}
			function ensureRuntime(sessionId) {
				if (runtime) return runtime;
				if(hostDocument?.addEventListener&&!visibilityListening){hostDocument.addEventListener('visibilitychange',onVisibility);hostDocument.addEventListener('resume',onVisibility);visibilityListening=true;}
				lease = { sessionId: sessionId, id: hostWindow.crypto && typeof hostWindow.crypto.randomUUID === "function" ? hostWindow.crypto.randomUUID() : String(Date.now()) + ":" + String(Math.random()) };
				const currentLease = lease;
				runtime = createRuntime({
                    isOwnedHistory: options?.isOwnedHistory,
                    window: hostWindow, spOwned:options?.spOwned===true||options?.ownedSp===true, background:options?.background===true, persistentOwner:options?.persistentOwner===true||options?.spOwned===true||options?.ownedSp===true, rpc: (method,args,id,requestOptions)=>{
                        if(currentLease.quarantined&&!(currentLease.recoveryToken&&monotonicNow()<currentLease.recoveryDeadline&&args.spRecoveryToken===currentLease.recoveryToken&&args.scriptId==='extension-sp-database'&&['saveTavernChatData','saveTavernExtensionSettings','publishTavernSpAuthorityCache','assertTavernSpOwnedTask','prepareTavernSpOwnedSaveRetry','checkpointTavernSpOwnedTask'].includes(method)&&(!currentLease.recoveryTaskId||!args.payload?.taskId||args.payload.taskId===currentLease.recoveryTaskId)&&(method!=='checkpointTavernSpOwnedTask'||['completed','failed'].includes(args.payload?.phase))))return Promise.reject(new Error('SP 执行已隔离，仅允许显式保存重试（RPC: '+method+'; recoveryToken: '+(args.spRecoveryToken?'present':'missing')+'; recoveryWindow: '+(currentLease.recoveryToken&&monotonicNow()<currentLease.recoveryDeadline?'valid':'expired')+'）'));
                        return invoke(method,{...args,runtimeId:currentLease.id},id,requestOptions);
                    }, onMutation: invalidate,
					onMvuLoadState: function (state) {
						if (lease !== currentLease) return;
						if (options && options.onMvuLoadState) options.onMvuLoadState(state);
						void claimWork();
					},
                    onInitializationState: function (state) {
                        if (lease === currentLease){drainNoticeOwner=null;options?.onInitializationState?.(state);void claimWork();}
                    },
					onReady: function (readySessionId) {
						if(lease===currentLease&&readySessionId===input?.sessionId)void claimWork();
					},
					onRecordReady: function (readySessionId,scriptIds,documentToken) {
						if (lease !== currentLease || !readySessionId || !input || input.sessionId !== readySessionId) return;
						const chatId = String(input.view && input.view.chatId || "");
						// MVU uses this identity to invalidate older asynchronous initialization.
						// An absent ID cancels the real chat's startup without initializing a replacement.
						if (!chatId) { void claimWork(); return; }
						return Promise.resolve(runtime.emit("CHAT_CHANGED", [chatId], input.view && input.view.tavernHelper,undefined,documentToken ? "startup:"+documentToken : undefined,undefined,scriptIds)).finally(function () { void claimWork(); });
					}
				});
				if (signals && typeof signals.subscribe === "function") {
					const stopWork = signals.subscribe(sessionId, "runtime-work", function () { void claimWork(); }, function (error) { console.warn("Tavern Script signal 连接正在恢复", error); }, function () { void claimWork(); });
                    const stopReset = signals.subscribe(sessionId, "runtime-reset", function () { if (lease === currentLease) resetRuntime(); });
                    workStop = function () { stopWork(); stopReset(); };
				}
				return runtime;
			}
				function invokeWithDeadline(method, currentLease, inspection, extra) {
				const Controller = hostWindow.AbortController;
				const controller = typeof Controller === "function" ? new Controller() : null;
				let deadlineTimer = null;
				const request = Promise.resolve().then(function () {
						return invoke(method, Object.assign({ runtimeId: currentLease.id,leaseProtocol:2, ready: tavernScriptRuntimeReady(inspection), mvuValidation:{cardPendingVersion:1,cardPendingScopeVersion:1,...(inspection.chatReadyId?{chatReadyId:inspection.chatReadyId}:{}),blocked:inspection.initializationBlocked===true,reason:inspection.initializationBlockReason||"",lifecycleRevision:inspection.lifecycleRevision||0,generalReady:tavernScriptGeneralReady(inspection)}, ...(inspection.initializationError ? { initializationError: inspection.initializationError } : {}) }, extra || {}), currentLease.sessionId, controller ? { signal: controller.signal } : undefined);
				});
				const deadline = new Promise(function (_resolve, reject) {
					deadlineTimer = hostWindow.setTimeout(function () {
						if (controller) controller.abort();
						reject(new Error("Tavern Script Host 请求超时"));
					}, requestTimeoutMs);
				});
				return Promise.race([request, deadline]).finally(function () {
					if (deadlineTimer !== null) hostWindow.clearTimeout(deadlineTimer);
				});
				}
				function scheduleClaimRetry(currentLease) {
					if (lease !== currentLease || claimRetryTimer !== null || claimRetryCount >= 6) return;
					const delay = Math.min(2000, 250 * Math.pow(2, claimRetryCount++));
					claimRetryTimer = hostWindow.setTimeout(function () {
						claimRetryTimer = null;
						if (lease === currentLease) void claimWork();
					}, delay);
				}
				async function claimWork() {
				if (!lease || lease.quarantined || !runtime || !input || !input.sessionId || !hasScriptRuntime(input.view)) return;
				const currentLease = lease;
				const currentRuntime = runtime;
				if (claimBusy === currentLease) { claimRequested = true; return; }
				claimBusy = currentLease;
                let finishWork;currentLease.idle=new Promise(resolve=>{finishWork=resolve;});
					let currentEvent = null, deferredDisplay = false;
					let leaseToken = "";
				const diagnostics = [];
				try {
					if (releasesPending > 0) await releaseBarrier;
                    if(spReleaseBarriers.has(currentLease.sessionId))await spReleaseBarriers.get(currentLease.sessionId);
					if (lease !== currentLease) return;
					const result = await invokeWithDeadline("claimTavernScriptWork", currentLease, currentRuntime.inspect());
                    if(result?.active&&result.unloadAccess){currentLease.unloadAccess={...result.unloadAccess,participants:result.unloadAccess.participants.map(p=>({...p,path:hostWindow.location?.origin?hostWindow.location.origin+p.path:p.path}))};currentRuntime.setUnloadAccess?.(currentLease.unloadAccess);}
					if (lease !== currentLease) {
						if (result && result.active) releaseLease(currentLease);
						return;
					}
					if (result?.resetRequired) { resetRuntime(); return; }
					ownership(result?.active===false);
                    if(result?.drainError)options?.onInitializationState?.({sessionId:currentLease.sessionId,phase:'failed',total:1,pending:0,failed:1,spDrainError:result.drainError});
                    if (result && result.active) claimRetryCount = 0;
					else scheduleClaimRetry(currentLease);
					if (Boolean(result && result.active) !== active) {
						active = Boolean(result && result.active);
						currentRuntime.sync(input.sessionId, active ? input.view : inactiveView(input.view));
					}
						currentEvent = result && result.event;
						leaseToken = String(result && result.leaseToken || "");
						if (active && currentEvent) {
                            if(currentEvent.createdChatId && currentRuntime.inspect().chatReadyId!==currentEvent.createdChatId)throw Error('建局任务对应的聊天已变化');
                            const displayJob=currentEvent.displayedMessage?displayedQueue.take(currentEvent.id,currentEvent.displayedMessage):null;
                            if(currentEvent.displayedMessage&&!displayJob)throw new Error('正文显示目标已退出，工作未执行');
							const started = await invokeWithDeadline("startTavernScriptWork", currentLease, currentRuntime.inspect(), { eventId: currentEvent.id, leaseToken: leaseToken });
							if (!started || started.started !== true) throw new Error("Tavern Script 工作租约已失效");
							if(currentEvent.createdChatId && (started.alreadyStarted || currentRuntime.inspect().chatReadyId!==currentEvent.createdChatId))throw Error('建局任务已开始或聊天已变化，拒绝重复执行');
							currentLease.workDeadline=monotonicNow()+(Number(currentEvent.executionBudgetMs)||91000);
                            let args;
                            if(displayJob){
                                currentLease.displayExecuting=true;
                                const presented=await currentRuntime.presentDisplayedMessage(displayJob.target,currentEvent.id,displayJob.current,currentEvent.context,currentEvent.onlyScriptIds);
                                if(presented?.pending===true && !displayJob.target.attempted){
                                    const cancelled=await invoke('cancelTavernDisplayedMessage',{eventId:currentEvent.id,runtimeId:currentLease.id},currentLease.sessionId);
                                    if(cancelled?.cancelled!==true)throw new Error('尚未执行的正文显示取消回执未被接受');
                                    displayedQueue.defer(currentEvent.id);currentEvent=null;deferredDisplay=true;return;
                                }
                                if(presented?.handled!==true)throw new Error('正文显示事件未完成');
                                diagnostics.push(...(presented.diagnostics||[]));args=presented.args;
                            } else args = await currentRuntime.emit(currentEvent.name, currentEvent.args, currentEvent.context, diagnostics, currentEvent.id, currentEvent.excludedScriptIds, currentEvent.onlyScriptIds, currentEvent.requiredRuntimeContract?{lifecycleRevision:currentEvent.expectedLifecycleRevision,expectedCardMvu:currentEvent.expectedCardMvu}:currentEvent.general?{general:true}:undefined);
							if (lease !== currentLease&&!drainingLeases.has(currentLease)) return;
							const completed = await invoke("completeTavernHelperEvent", { eventId: currentEvent.id, leaseToken: leaseToken, args: args, runtimeId: currentLease.id, diagnostics: diagnostics }, currentLease.sessionId);
							if(completed?.completed!==true)throw new Error('脚本事件完成回执未被接受，请检查恢复记录');
                            if(displayJob)displayedQueue.finish(currentEvent.id);
						}
                    if(active && !currentEvent && !claimRequested){
                        const queued=await displayedQueue.flush(currentLease.sessionId,currentRuntime,()=>lease===currentLease && active && !currentLease.quarantined,async(target,scriptIds,sequence)=>{
                            const identity=target.identity,helper=input?.view?.tavernHelper;
                            const current=()=>lease===currentLease&&active&&!currentLease.quarantined&&target.current()
                                && Number(input?.view?.tavernHelper?.lifecycleRevision||0)===identity.lifecycleRevision
                                && String(input?.view?.tavernHelper?.messages?.[identity.messageId]?.message||'')===identity.messageText
                                && Number(input?.view?.tavernHelper?.messages?.[identity.messageId]?.swipe_id||0)===identity.swipeId;
                            if(!current()||!hostWindow.crypto?.subtle)throw new Error('正文显示消息或校验能力已失效');
                            const bytes=new TextEncoder().encode(identity.messageText);
                            const digest=await hostWindow.crypto.subtle.digest('SHA-256',bytes);
                            if(!current())throw new Error('正文显示消息已变化');
                            const packet={sessionId:currentLease.sessionId,runtimeId:currentLease.id,eventId:'display-render:'+currentLease.id+':'+sequence,messageId:identity.messageId,lifecycleRevision:identity.lifecycleRevision,swipeId:identity.swipeId,bodyId:identity.bodyId,messageDigest:Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join(''),scriptIds};
                            if(target.wasStarted(packet.messageDigest))return {alreadyStarted:true,packet};
                            const result=await invoke('enqueueTavernDisplayedMessage',packet,currentLease.sessionId);
                            if(result?.queued&&!current()){await invoke('cancelTavernDisplayedMessage',{eventId:packet.eventId,runtimeId:currentLease.id},currentLease.sessionId);throw new Error('正文显示目标在排队期间已变化');}
                            return {...result,packet,current};
                        });
                        if(queued)claimRequested=true;
                    }
                    if(active && currentEvent && displayedQueue.hasPending())claimRequested=true;
				} catch (error) {
					if (lease !== currentLease&&!drainingLeases.has(currentLease)) return;
					console.warn("Tavern Helper 生命周期同步失败", error);
					if (currentEvent) {
                        if(currentEvent.displayedMessage)displayedQueue.finish(currentEvent.id,error);
						try {
								await invoke("completeTavernHelperEvent", { eventId: currentEvent.id, leaseToken: leaseToken, args: currentEvent.args, error: String(error && error.message || error), runtimeId: currentLease.id, diagnostics: diagnostics, ...(error?.dshSpSaveRecoveryBoundary?{spSaveRecoveryBoundary:error.dshSpSaveRecoveryBoundary}:{}) }, currentLease.sessionId);
							} catch (completeError) { console.warn("Tavern Helper 失败回执同步失败", completeError); }
						}
						scheduleClaimRetry(currentLease);
				} finally {
					delete currentLease.workDeadline;delete currentLease.displayExecuting;finishWork();
					if (claimBusy === currentLease) claimBusy = null;
					if (deferredDisplay) { claimRequested=false;scheduleClaimRetry(currentLease); }
                        else if (lease === currentLease && claimRequested) { claimRequested = false; void claimWork(); }
				}
			}
			async function heartbeat() {
				if (!lease || !runtime || !input || heartbeatBusy===lease) return;
				const currentLease = lease;
				heartbeatBusy=currentLease;
				try {
					const result = await invokeWithDeadline("heartbeatTavernScriptRuntime", currentLease, runtime.inspect());
                    if(lease===currentLease&&result?.active&&result.unloadAccess){currentLease.unloadAccess={...result.unloadAccess,participants:result.unloadAccess.participants.map(p=>({...p,path:hostWindow.location?.origin?hostWindow.location.origin+p.path:p.path}))};runtime.setUnloadAccess?.(currentLease.unloadAccess);}
					if (lease === currentLease && result?.resetRequired) { resetRuntime(); return; }
					if(lease===currentLease)ownership(result?.active===false);
                    if (lease === currentLease && Boolean(result && result.active) !== active) {
						active = Boolean(result && result.active);
						runtime.sync(input.sessionId, active ? input.view : inactiveView(input.view));
					}
					if(lease===currentLease&&(result?.workPending||result?.active===false))void claimWork();
				}
				catch (error) { if (lease === currentLease) console.warn("Tavern Script lease 心跳失败", error); }
				finally{if(heartbeatBusy===currentLease)heartbeatBusy=null;}
			}
			function sync(sessionId, view) {
				const nextSessionId = String(sessionId || "");
				if (!nextSessionId || !hasScriptRuntime(view)) { dispose(); return; }
				if (input && input.sessionId !== nextSessionId) dispose();
				const currentRuntime = ensureRuntime(nextSessionId);
				input = { sessionId: nextSessionId, view: view };
                const pendingSave=[...pendingReleases.values()].find(entry=>entry.lease.sessionId===nextSessionId&&entry.error);if(pendingSave)publishDrainFailure(pendingSave,pendingSave.terminal===true);
				currentRuntime.sync(nextSessionId, active ? view : inactiveView(view));
				if (heartbeatTimer === null && startHeartbeat) heartbeatTimer = startHeartbeat(function () { void heartbeat(); }, heartbeatIntervalMs);
				void claimWork();
			}
			return Object.freeze({
				sync: sync, dispose: dispose,
                ownedState:()=>runtime?.ownedState?.()||null,
                emitOwned:event=>{if((options?.spOwned!==true&&options?.ownedSp!==true)||!runtime||!active)return Promise.reject(Error('SP 持久执行者未取得执行权'));return runtime.emitOwned(event);},
                commandOwned:operation=>{if((options?.spOwned!==true&&options?.ownedSp!==true)||!runtime||!active)return Promise.reject(Error('SP 持久执行者未取得执行权'));return runtime.commandOwned(operation);},
                openOwnedUi:()=>{if((options?.spOwned!==true&&options?.ownedSp!==true)||!runtime||!active)throw Error('SP 持久执行者未取得执行权');return runtime.openOwnedUi();},
                presentDisplayedMessage: function(target){displayedQueue.add(target);void claimWork();},
                quarantine:error=>{
                    if((options?.spOwned===true||options?.ownedSp===true)&&lease&&runtime){lease.quarantined=true;lease.quarantineError=String(error||"SP 执行已隔离");delete lease.recoveryToken;return {retained:true};}
                    return dispose({quarantineError:error||"SP 执行已隔离"});
                },
                beginOwnedSaveRecovery:permit=>{
                    if(!lease?.quarantined||!runtime||permit?.runtimeId!==lease.id||typeof permit.token!=='string'||!permit.token||!permit.taskId)throw Error('SP 原保存恢复租约已失效');
                    lease.recoveryToken=permit.token;lease.recoveryTaskId=permit.taskId;lease.recoveryDeadline=monotonicNow()+Math.min(91000,permit.timeoutMs||91000);return {reserved:true};
                },
                finishOwnedSaveRecovery:token=>{
                    if(!lease?.quarantined||lease.recoveryToken!==token||monotonicNow()>=lease.recoveryDeadline)throw Error('SP 原保存恢复确认已失效');
                    lease.recoveryCommitted=true;return {committed:true};
                },
                resumeOwnedSaveRecovery:token=>{
                    if(!lease?.quarantined||!lease.recoveryCommitted||lease.recoveryToken!==token||monotonicNow()>=lease.recoveryDeadline)throw Error('SP save recovery resume expired');
                    lease.quarantined=false;delete lease.quarantineError;delete lease.recoveryCommitted;delete lease.recoveryToken;delete lease.recoveryTaskId;options?.onInitializationState?.(null);void heartbeat();void claimWork();return {resumed:true};
                },
                cancelOwnedSaveRecovery:token=>{if(lease?.recoveryToken===token){delete lease.recoveryToken;delete lease.recoveryTaskId;}},
                retrySpDrain:recovery=>pendingReleases.size?Promise.all([...pendingReleases.values()].map(entry=>entry.retry(recovery))):invoke('retryTavernBackgroundScriptDrain',{},input?.sessionId).then(result=>{if(result.released){options?.onInitializationState?.(null);void claimWork();}return [result];}),
				networkSources: function (frame) { return [...new Set([...(active&&runtime?runtime.networkSources(frame):[]),...[...pendingReleases.values()].filter(entry=>!entry.terminal&&!entry.lease.quarantined).flatMap(entry=>(entry.runtime.networkSources?.(frame)||[]).filter(id=>id==='extension-sp-database'))])]; },
                takeOver: async function(){
                    if(!lease||!runtime||!input)throw new Error('请先打开聊天');
                    const currentLease=lease,result=await invoke('takeTavernScriptRuntime',{runtimeId:currentLease.id},currentLease.sessionId);
                    if(lease!==currentLease)return false;
                    if(!result?.active)throw new Error('暂时无法切换脚本窗口');
                    active=true;ownership(false);runtime.sync(input.sessionId,input.view);void claimWork();return true;
                },
                cancelInitialization:message=>runtime?.cancelInitialization(message),
				retryMvuLoad: function () { return Boolean(runtime && active && runtime.retryMvuLoad()); },
				triggerButton: function (scriptId, name) {
					if (!runtime || !active) return Promise.reject(new Error("人物卡脚本正在其他窗口运行，或尚未加载完成"));
					return runtime.triggerButton(scriptId, name);
				},
				inspect: function () { return { active: active, input: input, runtime: runtime && runtime.inspect(),pendingSaves:[...pendingReleases.values()].map(entry=>({sessionId:entry.lease.sessionId,error:entry.error,running:entry.running,runtime:entry.runtime.inspect()})) }; }
			});
		}

		// R8 1.5: ordinary scripts take lifecycle events while only the MVU core (or a
		// companion waiting for it) is unready. Variable settlement still needs full readiness.
		function tavernScriptGeneralReady(inspection) {
			if (tavernScriptRuntimeReady(inspection)) return true;
			if (inspection?.spDatabaseReady === false && inspection.spCacheRetryAvailable === true) {
				const script = inspection.scripts?.[0];
				return Boolean(inspection.chatReadyId) &&
					!inspection.initializationError && !inspection.initializationBlocked && inspection.mvuDataReady !== false &&
					inspection.scripts?.length === 1 && script?.id === 'extension-sp-database' &&
					script.loaded === true && script.subscriptionsReady === true && !script.initializationFailed;
			}
			// A core that is still loading keeps the full wait, so a normal start delivers
			// every event; only an ended, failed core attempt releases the ordinary scripts.
			if (!inspection || inspection.mvuCoreFailed !== true) return false;
			const scripts = inspection && Array.isArray(inspection.scripts) ? inspection.scripts : [];
			return scripts.length > 0 && scripts.every(function (script) {
				if (!script) return false;
				if (script.id === "__dsh_official_mvu__" || ["official-mvu", "card-mvu"].includes(script.system) || script.awaitingCore === true) return true;
				return script.subscriptionsReady === true || script.initializationFailed === true;
			});
		}
		function tavernScriptRuntimeReady(inspection) {
			if (inspection && (inspection.initializationError || inspection.mvuDataReady === false || inspection.spDatabaseReady === false)) return false;
			const scripts = inspection && Array.isArray(inspection.scripts) ? inspection.scripts : [];
			return scripts.length > 0 && scripts.every(function (script) {
				if (script && (script.id === "__dsh_official_mvu__" || script.system === "card-mvu") && script.initializationFailed === true) return false;
				return script && (script.subscriptionsReady === true || script.initializationFailed === true);
			});
		}

		// The selected game's executor belongs to the plugin, not its disposable header.
		// Descendant navigation shares its owner; unrelated games never share a sandbox.
		function createTavernScriptSessionOwner(options) {
			const hostWindow = options.window || window;
			const sessions = options.sessions;
			const views = options.liveView || liveTavernView;
			const transition = options.transition || tavernSessionTransition;
			const listeners = new Set();
			let snapshot = { sessionId: "", loadState: null };
			let current = null, stopView = null, stopSessions = null, stopTransition = null;
			let started = false, observing = false, blockedByOtherWindow = false, mvuPauseBusy = false, mvuPauseError = "";
			const execution = (options.createExecution || createTavernScriptExecutionModule)({
				window: hostWindow, rpc: options.rpc || rpc,
				signals: options.signals || tavernSessionSignals,
				invalidate: function (sessionId) { views.invalidate(sessionId); },
				onMvuLoadState: function (state) { publish(current ? current.sessionId : "", state); },
                onInitializationState: function (state) { publish(current ? current.sessionId : "", snapshot.loadState, state); },
                onOwnershipChange: function(blocked){blockedByOtherWindow=blocked;publish(current?current.sessionId:'',snapshot.loadState)}
			});
            const presentDisplayed = target => execution.presentDisplayedMessage?.(target);
			function publish(sessionId, loadState, initializationState = snapshot.initializationState) {
                const mvuVersionSelection = current?.viewState?.view?.tavernMvuRuntime || null;
                const mvuSettlementPaused = Boolean(current?.viewState?.view?.tavernMvuSettlementPaused);
				if (snapshot.sessionId === sessionId && snapshot.loadState === loadState && snapshot.mvuVersionSelection === mvuVersionSelection && Boolean(snapshot.mvuSettlementPaused) === mvuSettlementPaused && Boolean(snapshot.mvuPauseBusy) === mvuPauseBusy && String(snapshot.mvuPauseError || "") === mvuPauseError && Boolean(snapshot.blockedByOtherWindow)===blockedByOtherWindow && snapshot.initializationState === initializationState) return;
				snapshot = { sessionId: sessionId, loadState: loadState, initializationState, mvuVersionSelection, ...(mvuSettlementPaused?{mvuSettlementPaused:true}:{}), ...(mvuPauseBusy?{mvuPauseBusy:true}:{}), ...(mvuPauseError?{mvuPauseError}:{}), ...(blockedByOtherWindow?{blockedByOtherWindow:true}:{}) };
				listeners.forEach(function (listener) { listener(); });
			}
			function selectedOwner() {
				let id = String(tavernCurrentSessionId(sessions) || "");
				const seen = new Set();
				while (id) {
					if (seen.has(id) || seen.size >= 32) return "";
					seen.add(id);
					const address = sessions.subagentAddress(id);
					if (!address) return id;
					if (address.childSessionId !== id) return "";
					id = String(address.parentSessionId || "");
				}
				return "";
			}
			function release(idlePagehide=false) {
				current = null;
				if (stopView) stopView();
				stopView = null;
				execution.dispose({idlePagehide});
				publish("", null);
			}
			function syncView() {
				if (!current || transition.getSnapshot()) return;
				const state = current.viewState;
				if (state && state.phase === "ready") { execution.sync(current.sessionId, state.view || {}); publish(current.sessionId,snapshot.loadState); }
			}
			function select() {
				if (!observing) return;
				const sessionId = selectedOwner();
				if ((current ? current.sessionId : "") === sessionId) return;
				release();
				if (!sessionId) return;
				const record = { sessionId: sessionId, viewState: null };
				current = record;
				publish(sessionId, null);
				stopView = views.subscribe(sessionId, function (state) {
					// Identity, not just the id: an old A response must not enter a new A lifetime.
					if (current !== record) return;
					record.viewState = state;
					syncView();
				});
			}
			function resume() {
				if (!started || observing) return;
				observing = true;
				stopSessions = sessions.list.subscribe(select);
				stopTransition = transition.subscribe(syncView);
				select();
                tavernDisplayedMessages.setDispatcher(presentDisplayed);
			}
			function suspend(event) {
                tavernDisplayedMessages.setDispatcher(null);
				observing = false;
				if (stopSessions) stopSessions();
				if (stopTransition) stopTransition();
				stopSessions = stopTransition = null;
				release(event?.type==="pagehide"&&event.persisted!==true);
			}
			return Object.freeze({
				start: function () {
					if (started) return;
					started = true;
					hostWindow.addEventListener("pagehide", suspend);
					hostWindow.addEventListener("pageshow", resume);
					resume();
				},
				dispose: function () {
					started = false;
					hostWindow.removeEventListener("pagehide", suspend);
					hostWindow.removeEventListener("pageshow", resume);
					suspend();
				},
				subscribe: function (listener) { listeners.add(listener); return function () { listeners.delete(listener); }; },
				getSnapshot: function () { return snapshot; },
				retryMvuLoad: function () { return execution.retryMvuLoad(); },
                // R8 1.5: switch this game's MVU settlement off (or back on) from the host page.
                setMvuSettlementPaused: async function (paused) {
                    const sessionId = current ? current.sessionId : "";
                    if (!sessionId || mvuPauseBusy) return;
                    mvuPauseBusy = true; mvuPauseError = ""; publish(sessionId, snapshot.loadState);
                    try { await (options.rpc || rpc)("setTavernMvuSettlementPaused", { paused: paused === true }, sessionId); views.invalidate(sessionId); }
                    catch (error) { mvuPauseError = String(error && error.message || error).slice(0, 300); }
                    finally { mvuPauseBusy = false; publish(current ? current.sessionId : "", snapshot.loadState); }
                },
                takeOver: function(){return execution.takeOver()},retrySpDrain:()=>execution.retrySpDrain()
			});
		}
