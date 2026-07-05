import assert from 'node:assert/strict';
import test from 'node:test';
import { MODEL_CATALOG, QUANTIZATIONS } from '../src/catalog.js';
import { estimateMemory, evaluateModel, recommendModels } from '../src/scoring.js';

const desktopGpu = {
  os: { platform: 'linux', release: 'test', arch: 'x64', hostname: 'test' },
  cpu: { model: 'Test CPU', cores: 16 },
  memory: { totalGb: 32, freeGb: 20 },
  gpu: {
    totalVramGb: 12,
    gpus: [{ name: 'NVIDIA RTX 3060', vendor: 'NVIDIA', memoryGb: 12, source: 'test' }],
  },
  runtimes: [],
};

const smallLaptop = {
  os: { platform: 'win32', release: 'test', arch: 'x64', hostname: 'test' },
  cpu: { model: 'Test Laptop CPU', cores: 8 },
  memory: { totalGb: 8, freeGb: 4 },
  gpu: { totalVramGb: 0, gpus: [] },
  runtimes: [],
};

test('memory estimate increases with quantization size', () => {
  const model = MODEL_CATALOG.find((item) => item.id === 'qwen2.5-7b-instruct');
  const q4 = QUANTIZATIONS.find((item) => item.id === 'Q4_K_M');
  const q8 = QUANTIZATIONS.find((item) => item.id === 'Q8_0');

  assert.ok(estimateMemory(model, q8, 8192).totalGb > estimateMemory(model, q4, 8192).totalGb);
});

test('12 GB GPU recommends a fitting 7B-class model for coding', () => {
  const qwenCoder = MODEL_CATALOG.find((item) => item.id === 'qwen2.5-coder-7b');
  const result = evaluateModel(qwenCoder, desktopGpu, { useCase: 'coding', contextTokens: 32768 });

  assert.equal(result.mode.fit, true);
  assert.ok(result.scores.total >= 70);
  assert.ok(result.memory.totalGb <= 12);
});

test('small CPU-only laptop still returns compact recommendations', () => {
  const recommendations = recommendModels(smallLaptop, { useCase: 'chat', contextTokens: 8192, top: 5 });

  assert.equal(recommendations.length, 5);
  assert.ok(recommendations.some((item) => item.mode.fit));
  assert.ok(recommendations[0].model.paramsB <= 8);
});
