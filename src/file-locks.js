import fs from 'node:fs/promises'
import path from 'node:path'

const locks = new Map()

function releaseFor(key) {
  const state = locks.get(key)
  if (!state) return
  const next = state.waiters.shift()
  if (next) {
    clearTimeout(next.timer)
    next.resolve(() => releaseFor(key))
    return
  }
  state.busy = false
  locks.delete(key)
}

async function acquire(file, { timeoutMs = 180000 } = {}) {
  const key = path.resolve(file)
  let state = locks.get(key)
  if (!state) {
    state = { busy: true, waiters: [] }
    locks.set(key, state)
    return () => releaseFor(key)
  }
  return new Promise((resolve, reject) => {
    const waiter = {
      resolve,
      reject,
      timer: null
    }
    if (timeoutMs > 0) {
      waiter.timer = setTimeout(() => {
        const index = state.waiters.indexOf(waiter)
        if (index >= 0) state.waiters.splice(index, 1)
        reject(new Error(`timeout aguardando lock do arquivo ${key} após ${timeoutMs}ms`))
      }, timeoutMs)
      waiter.timer.unref?.()
    }
    state.waiters.push(waiter)
  })
}

export async function withFileLock(file, fn, options = {}) {
  const release = await acquire(file, options)
  try {
    return await fn()
  } finally {
    release()
  }
}

export async function withFileLocks(files, fn, options = {}) {
  const keys = [...new Set((files ?? []).map((file) => path.resolve(String(file))))].sort()
  const releases = []
  try {
    for (const key of keys) releases.push(await acquire(key, options))
    return await fn()
  } finally {
    for (const release of releases.reverse()) release()
  }
}

export async function atomicWriteFile(file, content, options = {}) {
  const target = path.resolve(file)
  await fs.mkdir(path.dirname(target), { recursive: true })
  const temp = path.join(path.dirname(target), `.${path.basename(target)}.tmp-${process.pid}-${Math.random().toString(36).slice(2, 10)}`)
  try {
    await fs.writeFile(temp, content, { encoding: 'utf8', mode: options.mode })
    await fs.rename(temp, target)
  } catch (error) {
    await fs.rm(temp, { force: true }).catch(() => {})
    throw error
  }
  return target
}
