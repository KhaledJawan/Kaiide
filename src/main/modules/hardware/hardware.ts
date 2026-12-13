import { cpus, totalmem, freemem, platform, arch } from 'node:os'
import { execFile } from 'node:child_process'
import { statfs } from 'node:fs/promises'
import type { HardwareSnapshot } from '@shared/types'

// Hardware monitor. Reports only what can be measured. GPU metrics come from nvidia-smi
// when present; other GPUs are reported as "not measured" instead of being estimated.

let lastCpu: { idle: number; total: number } | null = null

function cpuTimes(): { idle: number; total: number } {
  let idle = 0
  let total = 0
  for (const c of cpus()) {
    idle += c.times.idle
    total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle
  }
  return { idle, total }
}

function nvidiaSmi(): Promise<HardwareSnapshot['gpu']> {
  return new Promise((resolve) => {
    execFile('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'], { timeout: 3000, windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null)
      const first = stdout.trim().split('\n')[0]
      if (!first) return resolve(null)
      const [name, util, used, total] = first.split(',').map((s) => s.trim())
      resolve({
        name: name ?? 'NVIDIA GPU',
        utilizationPercent: Number.isFinite(Number(util)) ? Number(util) : null,
        memoryUsed: Number.isFinite(Number(used)) ? Number(used) * 1024 * 1024 : null,
        memoryTotal: Number.isFinite(Number(total)) ? Number(total) * 1024 * 1024 : null
      })
    })
  })
}

export async function hardwareSnapshot(storagePath: string): Promise<HardwareSnapshot> {
  const now = cpuTimes()
  let usage: number | null = null
  if (lastCpu) {
    const dt = now.total - lastCpu.total
    usage = dt > 0 ? Math.max(0, Math.min(100, (1 - (now.idle - lastCpu.idle) / dt) * 100)) : null
  }
  lastCpu = now
  let storageFree: number | null = null
  let storageTotal: number | null = null
  try {
    const s = await statfs(storagePath)
    storageFree = s.bavail * s.bsize
    storageTotal = s.blocks * s.bsize
  } catch {
    /* unsupported */
  }
  const gpu = await nvidiaSmi()
  const isAppleSilicon = platform() === 'darwin' && arch() === 'arm64'
  return {
    cpuModel: cpus()[0]?.model ?? 'Unknown CPU',
    cpuCores: cpus().length,
    cpuUsagePercent: usage,
    memoryTotal: totalmem(),
    memoryUsed: totalmem() - freemem(),
    storageFree,
    storageTotal,
    gpu,
    gpuNote: gpu
      ? 'Measured with nvidia-smi'
      : isAppleSilicon
        ? 'Apple Silicon shares memory between CPU and GPU; GPU usage is not measured.'
        : 'No supported GPU monitor found (nvidia-smi). GPU usage is not measured.',
    platform: platform(),
    arch: arch()
  }
}
