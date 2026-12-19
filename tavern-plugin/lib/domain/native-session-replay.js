import { checkSessionLog } from '@deepseek-ai/dsh-session'
import { ArraySessionData } from '@deepseek-ai/dsh-session-data'
import { Session } from '@deepseek-ai/dsh-session-store'

// An isolated, writable replay has its own event array and no writer or
// publication. Keep the inherited cut separate from the replay delimiter.
export function replayNativeSession({ header, events, inheritedEventCount, eventState = 'snapshot' }, service, projections, SessionType = Session) {
  const log = checkSessionLog(header.id, structuredClone(header), events, inheritedEventCount, eventState)
  return SessionType.fromData(new ArraySessionData(log, service), { mode: 'restore', projections })
}

export function previewNativeSession(session, projections) {
  return replayNativeSession({
    header: session.header,
    events: session.snapshotEvents(),
    inheritedEventCount: session.inheritedEventCount,
    eventState: 'shared-frozen'
  }, session.data.service, projections, session.constructor)
}
