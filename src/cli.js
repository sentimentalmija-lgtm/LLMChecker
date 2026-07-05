#!/usr/bin/env node

import fs from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import process from 'node:process';
import { MODEL_CATALOG, USE_CASES } from './catalog.js';
import { applyHardwareOverrides, detectHardware } from './hardware.js';
import { recommendModels } from './scoring.js';
import { renderCatalog, renderDashboard, renderDoctor, renderHelp, renderSystemPanel } from './ui.js';

const PACKAGE_JSON = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
const VERSION = PACKAGE_JSON.version || '0.0.0';

function parseNumber(value, name) {
  const normalized = String(value).toLowerCase().replace(/gb|g|threads|thread|t/g, '');
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0) {
    throw new Error(`Invalid ${name}: ${value}`);
  }
  return parsed;
}

function parseTokens(value) {
  const input = String(value).trim().toLowerCase();
  const multiplier = input.endsWith('k') ? 1000 : input.endsWith('m') ? 1000000 : 1;
  const numeric = input.replace(/[km]$/, '');
  const parsed = Number(numeric);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new Error(`Invalid context token value: ${value}`);
  }
  return Math.round(parsed * multiplier);
}

function readOption(args, index, name) {
  const value = args[index + 1];
  if (!value || value.startsWith('-')) {
    throw new Error(`Missing value for ${name}`);
  }
  return value;
}

function parseArgs(argv) {
  const args = [...argv];
  const options = {
    command: 'recommend',
    useCase: 'general',
    contextTokens: 8192,
    top: 12,
    sort: 'score',
    json: false,
    showHostname: false,
    detectRuntimes: true,
    overrides: {},
  };

  if (args[0] && !args[0].startsWith('-')) {
    options.command = args.shift();
  }

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '-h' || arg === '--help') {
      options.command = 'help';
    } else if (arg === '-v' || arg === '--version') {
      options.command = 'version';
    } else if (arg === '--json') {
      options.json = true;
    } else if (arg === '--show-hostname') {
      options.showHostname = true;
    } else if (arg === '--no-color') {
      process.env.NO_COLOR = '1';
    } else if (arg === '--no-runtimes') {
      options.detectRuntimes = false;
    } else if (arg === '--use-case') {
      options.useCase = readOption(args, index, arg);
      index += 1;
    } else if (arg === '--context') {
      options.contextTokens = parseTokens(readOption(args, index, arg));
      index += 1;
    } else if (arg === '--top') {
      options.top = parseNumber(readOption(args, index, arg), 'top');
      index += 1;
    } else if (arg === '--sort') {
      options.sort = readOption(args, index, arg);
      index += 1;
    } else if (arg === '--ram') {
      options.overrides.ramGb = parseNumber(readOption(args, index, arg), 'RAM');
      index += 1;
    } else if (arg === '--vram') {
      options.overrides.vramGb = parseNumber(readOption(args, index, arg), 'VRAM');
      index += 1;
    } else if (arg === '--cpu') {
      options.overrides.cpuCores = parseNumber(readOption(args, index, arg), 'CPU threads');
      index += 1;
    } else if (arg === '--gpu') {
      options.overrides.gpuName = readOption(args, index, arg);
      index += 1;
    } else if (arg === '--profile') {
      options.profile = readOption(args, index, arg);
      index += 1;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }

  if (!['help', 'version', 'recommend', 'system', 'models', 'doctor'].includes(options.command)) {
    throw new Error(`Unknown command: ${options.command}`);
  }
  if (!USE_CASES.includes(options.useCase)) {
    throw new Error(`Unknown use case: ${options.useCase}. Expected one of: ${USE_CASES.join(', ')}`);
  }
  if (!['score', 'fit', 'quality', 'speed', 'memory'].includes(options.sort)) {
    throw new Error('Unknown sort. Expected one of: score, fit, quality, speed, memory');
  }

  options.top = Math.max(1, Math.min(50, Math.round(options.top)));
  return options;
}

async function loadProfile(path) {
  const content = await fs.readFile(path, 'utf8');
  return JSON.parse(content);
}

function toJson(hardware, recommendations, options) {
  const outputHardware = structuredClone(hardware);
  if (!options.showHostname && outputHardware.os) {
    outputHardware.os.hostname = '[redacted]';
  }

  return JSON.stringify(
    {
      options: {
        command: options.command,
        useCase: options.useCase,
        contextTokens: options.contextTokens,
        top: options.top,
        sort: options.sort,
        showHostname: options.showHostname,
      },
      hardware: outputHardware,
      recommendations,
      catalogSize: MODEL_CATALOG.length,
    },
    null,
    2,
  );
}

async function getHardware(options) {
  const detected = options.profile ? await loadProfile(options.profile) : await detectHardware({ detectRuntimes: options.detectRuntimes });
  return applyHardwareOverrides(detected, options.overrides);
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.command === 'help') {
    console.log(renderHelp());
    return;
  }
  if (options.command === 'version') {
    console.log(VERSION);
    return;
  }
  if (options.command === 'models') {
    console.log(options.json ? JSON.stringify({ models: MODEL_CATALOG }, null, 2) : renderCatalog());
    return;
  }

  const hardware = await getHardware(options);
  const recommendations = recommendModels(hardware, options);

  if (options.json) {
    console.log(toJson(hardware, recommendations, options));
    return;
  }

  if (options.command === 'system') {
    console.log(renderSystemPanel(hardware));
    return;
  }
  if (options.command === 'doctor') {
    console.log(renderDoctor(hardware, recommendations, options));
    return;
  }

  console.log(renderDashboard(hardware, recommendations, options));
}

main().catch((error) => {
  console.error(`llm-checker: ${error.message}`);
  process.exitCode = 1;
});
