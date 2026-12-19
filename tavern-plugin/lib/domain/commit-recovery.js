// Observers may throw after a durable commit. Never replay a write when
// checking its receipt. A missing or conflicting receipt leaves it failed.
export async function acknowledgeCommittedWrite(write, readReceipt) {
  try { return await write() }
  catch (error) {
    let receipt
    try { receipt = await readReceipt(error) }
    catch (verification) {
      throw Object.assign(new AggregateError([error, verification], '无法核实保存结果，请重新读取后核对'), {code:'COMMIT_RECEIPT_UNKNOWN'})
    }
    if (receipt === undefined) throw error
    return receipt
  }
}

export async function rethrowAfterCompensation(error, restore, message) {
  if (error?.code === 'COMMIT_RECEIPT_UNKNOWN') throw error
  try { await restore() }
  catch (rollbackError) {
    throw Object.assign(new AggregateError([error, rollbackError], message), {code:'CROSS_STORAGE_COMPENSATION_FAILED'})
  }
  throw error
}
