import { watch } from 'node:fs'
import { lstat } from 'node:fs/promises'
import path from 'node:path'
import { performance } from 'node:perf_hooks'
import { setTimeout as delay } from 'node:timers/promises'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'

// fs.watch on Windows subscribes to LastAccess as well as writes. An archive
// reading an old NTFS file can therefore invalidate itself. Use the same native
// subscription except for LastAccess. Each checkpoint drains the kernel handles
// directly, so a delayed callback or unread pipe cannot hide a completed write.
// Keep the observer inline: stopped deployments import this module by Git blob.
const windowsObserver = String.raw`
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
try {
Add-Type -TypeDefinition @"
using System;
using System.ComponentModel;
using System.IO;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public sealed class StoppedHomeDirectory {
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern SafeFileHandle CreateFileW(string path, uint access, uint share,
        IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool ReadDirectoryChangesW(SafeFileHandle dir, IntPtr buffer, uint capacity,
        bool recursive, uint filter, IntPtr bytes, IntPtr overlapped, IntPtr callback);
    [DllImport("kernel32.dll", SetLastError=true)]
    static extern bool GetOverlappedResult(SafeFileHandle dir, IntPtr overlapped,
        out uint bytes, bool wait);

    const int Capacity = 65536;
    // FileName, DirectoryName, Attributes, Size, LastWrite, Creation, Security.
    const uint Filter = 0x15f;
    readonly SafeFileHandle handle;
    readonly string scope;
    // Process-lifetime buffers must remain valid during pending asynchronous I/O.
    readonly IntPtr buffer = Marshal.AllocHGlobal(Capacity);
    readonly IntPtr request = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(System.Threading.NativeOverlapped)));
    public string Last { get; private set; }

    public StoppedHomeDirectory(string home, string scope) {
        this.scope = scope;
        handle = CreateFileW(Path.Combine(home, scope), 1, 7, IntPtr.Zero, 3,
            0x42000000, IntPtr.Zero); // LIST_DIRECTORY, shared, BACKUP_SEMANTICS | OVERLAPPED
        if (handle.IsInvalid) throw new Win32Exception(Marshal.GetLastWin32Error());
        Arm();
    }

    void Arm() {
        Marshal.StructureToPtr(new System.Threading.NativeOverlapped(), request, false);
        if (!ReadDirectoryChangesW(handle, buffer, Capacity, scope.Length != 0,
                Filter, IntPtr.Zero, request, IntPtr.Zero))
            throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    public long Drain() {
        long count = 0;
        for (int batch = 0; batch < 64; batch++) {
            uint bytes;
            if (!GetOverlappedResult(handle, request, out bytes, false)) {
                int error = Marshal.GetLastWin32Error();
                if (error == 996) return count; // ERROR_IO_INCOMPLETE: still watching
                throw new Win32Exception(error);
            }
            if (bytes == 0) throw new IOException("directory notification buffer overflow");
            int offset = 0;
            while (true) {
                int next = Marshal.ReadInt32(buffer, offset);
                int action = Marshal.ReadInt32(buffer, offset + 4);
                int length = Marshal.ReadInt32(buffer, offset + 8);
                string name = Marshal.PtrToStringUni(IntPtr.Add(buffer, offset + 12), length / 2);
                if (scope.Length != 0 || !(String.Equals(name, "runtime", StringComparison.OrdinalIgnoreCase)
                                        || String.Equals(name, "logs", StringComparison.OrdinalIgnoreCase))) {
                    count++;
                    string kind = action == 3 ? "change" : "rename";
                    Last = kind + " " + Path.Combine(scope, name.Substring(0, Math.Min(name.Length, 160)));
                }
                if (next == 0) break;
                offset += next;
            }
            Arm();
        }
        throw new IOException("directory notification backlog did not drain");
    }
}
"@
$observers = foreach ($scope in '', 'profile-data', 'profiles') {
    [StoppedHomeDirectory]::new($env:DSH_STOPPED_WATCH_HOME, $scope)
}
[Console]::WriteLine('ready')
while (($command = [Console]::ReadLine()) -ne $null) {
    if ($command -ne 'check') { throw 'invalid observer command' }
    $count = 0L
    $last = ''
    foreach ($observer in $observers) {
        $changes = $observer.Drain()
        if ($changes) {
            $count += $changes
            $last = $observer.Last
        }
    }
    [Console]::WriteLine((ConvertTo-Json -Compress -InputObject @($count, $last)))
}
} catch {
    [Console]::WriteLine((ConvertTo-Json -Compress -InputObject @{error=$_.Exception.GetBaseException().Message}))
    exit 1
}
`

function observeWindows(home, timeoutMs, signal) {
  const systemRoot = process.env.SystemRoot
  const powershell = systemRoot
    ? path.join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe') : 'powershell.exe'
  const child = spawn(powershell, ['-NoProfile', '-NonInteractive', '-Command', windowsObserver], {
    env: { ...process.env, DSH_STOPPED_WATCH_HOME: path.toNamespacedPath(path.resolve(home)) },
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  const replies = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  let failure
  child.on('error', error => { failure = error })
  child.stdin.on('error', error => { failure = error })
  const closed = new Promise(resolve => child.once('close', resolve))
  const stop = () => { child.kill() }
  signal?.addEventListener('abort', stop, { once: true })
  async function reply() {
    const timeout = setTimeout(() => { failure = new Error('停服目录监视器响应超时'); stop() }, timeoutMs)
    try {
      signal?.throwIfAborted()
      const { value, done } = await replies.next()
      signal?.throwIfAborted()
      if (done || failure) throw failure || new Error('停服目录监视器意外退出')
      if (value === 'ready') return value
      const record = JSON.parse(value)
      if (record.error) throw new Error('停服目录监视失败 ' + JSON.stringify(record.error.slice(0, 200)))
      return record
    } finally {
      clearTimeout(timeout)
    }
  }
  return {
    async ready() {
      if (await reply() !== 'ready') throw new Error('停服目录监视器未就绪')
    },
    async drain() {
      child.stdin.write('check\n')
      return reply()
    },
    async close() {
      signal?.removeEventListener('abort', stop)
      // EOF also releases the native handles when the parent exits unexpectedly.
      child.stdin.end()
      const timeout = setTimeout(stop, 1000)
      try { await closed } finally { clearTimeout(timeout) }
    },
  }
}

// These two files were still being published after the native process exited.
// Check their identities as well as watching for writes to other business data.
const configNames = ['settings.yaml.imported', 'profiles/tavern/cordis.yml']
async function configIdentity(home) {
  return Promise.all(configNames.map(async name => {
    try {
      const entry = await lstat(path.join(home, name), { bigint: true })
      return [entry.dev, entry.ino, entry.size, entry.mtimeNs, entry.ctimeNs].join('/')
    } catch (error) {
      if (error.code === 'ENOENT') return 'absent'
      throw error
    }
  }))
}

// The caller has stopped the service. Keep watching across the transition
// from the quiet interval into the backup; publish a manifest only after the
// final checkpoint. Copy-time byte and file identity checks remain necessary.
export async function withSettledHome(home, action, { quietMs = 8_000, timeoutMs = 60_000, signal } = {}) {
  if (!(quietMs > 0 && timeoutMs >= quietMs)) throw new Error('备份静稳期限无效')
  const watchers = []
  const excludedRoot = new Set(['runtime', 'logs'])
  let writes = 0
  let watchError
  let windows
  let lastChange = ''
  const listen = (directory, recursive) => {
    const watcher = watch(path.join(home, directory), { recursive }, (type, name) => {
      if (!directory && excludedRoot.has(name)) return
      writes++
      lastChange = type + ' ' + path.join(directory, name?.slice(0, 160) || '(unknown)')
    })
    watchers.push(watcher)
    watcher.on('error', error => { watchError = error })
  }
  async function checkObservation() {
    signal?.throwIfAborted()
    if (watchError) throw watchError
    if (windows) {
      const [count, last] = await windows.drain()
      writes += count
      if (count) lastChange = last
    }
  }
  try {
    signal?.throwIfAborted()
    let identity = await configIdentity(home)
    if (process.platform === 'win32') {
      windows = observeWindows(home, timeoutMs, signal)
      await windows.ready()
    } else {
      listen('', false)
      for (const directory of ['profile-data', 'profiles']) listen(directory, true)
    }
    const start = performance.now()
    let quietFrom = start
    let previousWrites = writes
    for (;;) {
      const current = await configIdentity(home)
      await checkObservation()
      const now = performance.now()
      const changedConfig = current.findIndex((value, i) => value !== identity[i])
      if (changedConfig !== -1 && writes === previousWrites) {
        writes++
        lastChange = 'identity ' + configNames[changedConfig]
      }
      if (previousWrites !== writes) {
        quietFrom = now
        previousWrites = writes
        identity = current
      }
      if (now - quietFrom >= quietMs) break
      if (now - start >= timeoutMs) throw new Error('停服后配置或存档仍在写入，未开始备份 ' + JSON.stringify(lastChange))
      await delay(Math.min(250, Math.ceil(quietMs - (now - quietFrom))), undefined, { signal })
    }
    async function checkpoint() {
      const current = await configIdentity(home)
      await checkObservation()
      const changedConfig = current.findIndex((value, i) => value !== identity[i])
      if (writes !== previousWrites || changedConfig !== -1) {
        const detail = changedConfig !== -1 ? 'identity ' + configNames[changedConfig] : lastChange
        throw new Error('备份期间配置或存档发生变化，不能发布完成回执 ' + JSON.stringify(detail))
      }
    }
    await checkpoint()
    return await action({ checkpoint, writes, quietMs })
  } finally {
    for (const watcher of watchers) watcher.close()
    await windows?.close()
  }
}
