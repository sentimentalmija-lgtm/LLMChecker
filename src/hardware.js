import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

async function runCommand(command, args = [], timeout = 2500) {
  try {
    const { stdout, stderr } = await execFileAsync(command, args, {
      timeout,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return `${stdout}${stderr}`.trim();
  } catch {
    return '';
  }
}

function gbFromBytes(bytes) {
  const value = Number(bytes);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return value / 1024 / 1024 / 1024;
}

function inferVendor(name = '') {
  const value = name.toLowerCase();
  if (value.includes('nvidia') || value.includes('geforce') || value.includes('rtx') || value.includes('quadro')) {
    return 'NVIDIA';
  }
  if (value.includes('amd') || value.includes('radeon')) return 'AMD';
  if (value.includes('apple')) return 'Apple';
  if (value.includes('intel') || value.includes('iris') || value.includes('uhd')) return 'Intel';
  return 'Unknown';
}

function normalizeGpu(gpu) {
  const memoryGb = Number(gpu.memoryGb) || 0;
  return {
    name: gpu.name || 'Unknown GPU',
    vendor: gpu.vendor || inferVendor(gpu.name),
    memoryGb,
    driver: gpu.driver || '',
    memoryEstimated: Boolean(gpu.memoryEstimated),
    sharedMemory: Boolean(gpu.sharedMemory),
    source: gpu.source || 'unknown',
  };
}

function mergeGpus(groups) {
  const merged = [];
  for (const group of groups) {
    for (const raw of group) {
      const gpu = normalizeGpu(raw);
      const key = gpu.name.toLowerCase().replace(/\s+/g, ' ');
      const existing = merged.find((item) => item.name.toLowerCase().replace(/\s+/g, ' ') === key);
      if (!existing) {
        merged.push(gpu);
        continue;
      }
      if (gpu.memoryGb > existing.memoryGb) existing.memoryGb = gpu.memoryGb;
      if (!existing.driver && gpu.driver) existing.driver = gpu.driver;
      existing.memoryEstimated = Boolean(existing.memoryEstimated && gpu.memoryEstimated);
      if (gpu.source === 'nvidia-smi') existing.source = gpu.source;
    }
  }
  return merged;
}

async function detectNvidiaGpus() {
  const output = await runCommand('nvidia-smi', [
    '--query-gpu=name,memory.total,driver_version',
    '--format=csv,noheader,nounits',
  ]);
  if (!output) return [];
  return output
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [name, memoryMiB, driver] = line.split(',').map((part) => part.trim());
      return {
        name,
        vendor: 'NVIDIA',
        memoryGb: Number(memoryMiB) / 1024,
        driver,
        source: 'nvidia-smi',
      };
    })
    .filter((gpu) => gpu.name && Number.isFinite(gpu.memoryGb));
}

async function detectWindowsGpus() {
  if (process.platform !== 'win32') return [];
  const script = [
    'Get-CimInstance Win32_VideoController',
    'Select-Object Name,AdapterRAM,DriverVersion',
    'ConvertTo-Json -Depth 3',
  ].join(' | ');
  const output = await runCommand('powershell', [
    '-NoProfile',
    '-ExecutionPolicy',
    'Bypass',
    '-Command',
    script,
  ]);
  if (!output) return [];
  try {
    const parsed = JSON.parse(output);
    const items = Array.isArray(parsed) ? parsed : [parsed];
    return items
      .filter((item) => item && item.Name)
      .map((item) => ({
        name: item.Name,
        vendor: inferVendor(item.Name),
        memoryGb: gbFromBytes(item.AdapterRAM),
        driver: item.DriverVersion || '',
        memoryEstimated: true,
        source: 'win32-video',
      }));
  } catch {
    return [];
  }
}

async function detectMacGpus(totalRamGb) {
  if (process.platform !== 'darwin') return [];
  const output = await runCommand('system_profiler', ['SPDisplaysDataType', '-json'], 5000);
  if (!output) return [];
  try {
    const parsed = JSON.parse(output);
    const items = parsed.SPDisplaysDataType || [];
    return items.map((item) => {
      const name = item.sppci_model || item._name || 'Apple GPU';
      const vendor = inferVendor(name);
      const isApple = vendor === 'Apple' || os.cpus()[0]?.model?.toLowerCase().includes('apple');
      return {
        name,
        vendor: isApple ? 'Apple' : vendor,
        memoryGb: isApple ? totalRamGb * 0.7 : gbFromBytes(item.spdisplays_vram_shared || item.spdisplays_vram),
        driver: '',
        sharedMemory: isApple,
        source: 'system-profiler',
      };
    });
  } catch {
    return [];
  }
}

async function detectLinuxGpus() {
  if (process.platform !== 'linux') return [];
  const output = await runCommand('lspci', []);
  if (!output) return [];
  return output
    .split(/\r?\n/)
    .filter((line) => /vga|3d|display/i.test(line))
    .map((line) => {
      const name = line.replace(/^[0-9a-f:.]+\s+/i, '').replace(/^.*controller:\s*/i, '').trim();
      return {
        name,
        vendor: inferVendor(name),
        memoryGb: 0,
        driver: '',
        source: 'lspci',
      };
    });
}

async function detectRuntimeProviders() {
  const checks = [
    {
      name: 'Ollama',
      command: 'ollama',
      args: ['--version'],
      parse: (output) => output.replace(/^ollama version\s*/i, '').trim(),
    },
    {
      name: 'llama.cpp',
      command: 'llama-cli',
      args: ['--version'],
      parse: (output) => output.split(/\r?\n/)[0],
    },
    {
      name: 'llama.cpp server',
      command: 'llama-server',
      args: ['--version'],
      parse: (output) => output.split(/\r?\n/)[0],
    },
    {
      name: 'LM Studio CLI',
      command: 'lms',
      args: ['--version'],
      parse: (output) => output.split(/\r?\n/)[0],
    },
    {
      name: 'Docker',
      command: 'docker',
      args: ['--version'],
      parse: (output) => output.replace(/^Docker version\s*/i, '').trim(),
    },
    {
      name: 'Python',
      command: process.platform === 'win32' ? 'python' : 'python3',
      args: ['--version'],
      parse: (output) => output.trim(),
    },
  ];

  const results = await Promise.all(
    checks.map(async (check) => {
      const output = await runCommand(check.command, check.args, 1800);
      if (!output) return null;
      return {
        name: check.name,
        version: check.parse(output) || 'detected',
      };
    }),
  );
  return results.filter(Boolean);
}

export async function detectHardware(options = {}) {
  const totalRamGb = gbFromBytes(os.totalmem());
  const freeRamGb = gbFromBytes(os.freemem());
  const cpus = os.cpus();
  const cpuModel = cpus[0]?.model || 'Unknown CPU';

  const [nvidia, windows, mac, linux, runtimes] = await Promise.all([
    detectNvidiaGpus(),
    detectWindowsGpus(),
    detectMacGpus(totalRamGb),
    detectLinuxGpus(),
    options.detectRuntimes === false ? Promise.resolve([]) : detectRuntimeProviders(),
  ]);

  const gpus = mergeGpus([nvidia, windows, mac, linux]).sort((a, b) => b.memoryGb - a.memoryGb);
  const totalVramGb = gpus.reduce((sum, gpu) => sum + (gpu.memoryGb || 0), 0);

  return {
    os: {
      platform: process.platform,
      release: os.release(),
      arch: os.arch(),
      hostname: os.hostname(),
    },
    cpu: {
      model: cpuModel.replace(/\s+/g, ' ').trim(),
      cores: cpus.length || 1,
    },
    memory: {
      totalGb: totalRamGb,
      freeGb: freeRamGb,
    },
    gpu: {
      totalVramGb,
      gpus,
    },
    runtimes,
    detectedAt: new Date().toISOString(),
  };
}

export function applyHardwareOverrides(hardware, overrides = {}) {
  const next = structuredClone(hardware);
  if (Number.isFinite(overrides.ramGb)) {
    next.memory.totalGb = overrides.ramGb;
    next.memory.freeGb = Math.min(next.memory.freeGb || overrides.ramGb, overrides.ramGb);
  }
  if (Number.isFinite(overrides.cpuCores)) {
    next.cpu.cores = overrides.cpuCores;
  }
  if (Number.isFinite(overrides.vramGb)) {
    const gpuName = overrides.gpuName || next.gpu.gpus[0]?.name || 'Manual GPU';
    next.gpu.gpus = [
      {
        name: gpuName,
        vendor: inferVendor(gpuName),
        memoryGb: overrides.vramGb,
        driver: '',
        source: 'manual',
      },
    ];
    next.gpu.totalVramGb = overrides.vramGb;
  } else if (overrides.gpuName && next.gpu.gpus[0]) {
    next.gpu.gpus[0].name = overrides.gpuName;
    next.gpu.gpus[0].vendor = inferVendor(overrides.gpuName);
  }
  return next;
}
