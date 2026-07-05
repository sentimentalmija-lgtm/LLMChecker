import assert from 'node:assert/strict';
import test from 'node:test';
import { stripAnsi } from '../src/ansi.js';
import { recommendModels } from '../src/scoring.js';
import { renderDashboard, renderRecommendationTable } from '../src/ui.js';

const hardware = {
  os: { platform: 'linux', release: 'test', arch: 'x64', hostname: 'test' },
  cpu: { model: 'Fixture CPU', cores: 12 },
  memory: { totalGb: 32, freeGb: 24 },
  gpu: {
    totalVramGb: 12,
    gpus: [{ name: 'NVIDIA RTX 3060', vendor: 'NVIDIA', memoryGb: 12, source: 'test' }],
  },
  runtimes: [],
};

test('recommendation table fits an 80 column terminal', () => {
  const previousColumns = process.env.COLUMNS;
  process.env.COLUMNS = '80';

  try {
    const recommendations = recommendModels(hardware, { useCase: 'coding', contextTokens: 32768, top: 8 });
    const output = renderRecommendationTable(recommendations);
    const longestLine = Math.max(...output.split('\n').map((line) => stripAnsi(line).length));

    assert.ok(longestLine <= 80, `longest line was ${longestLine} columns`);
  } finally {
    if (previousColumns === undefined) {
      delete process.env.COLUMNS;
    } else {
      process.env.COLUMNS = previousColumns;
    }
  }
});

test('dashboard fits an 80 column terminal', () => {
  const previousColumns = process.env.COLUMNS;
  process.env.COLUMNS = '80';

  try {
    const recommendations = recommendModels(hardware, { useCase: 'coding', contextTokens: 32768, top: 5 });
    const output = renderDashboard(hardware, recommendations, {
      useCase: 'coding',
      contextTokens: 32768,
      sort: 'score',
    });
    const longestLine = Math.max(...output.split('\n').map((line) => stripAnsi(line).length));

    assert.ok(longestLine <= 80, `longest line was ${longestLine} columns`);
  } finally {
    if (previousColumns === undefined) {
      delete process.env.COLUMNS;
    } else {
      process.env.COLUMNS = previousColumns;
    }
  }
});
