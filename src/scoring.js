import { MODEL_CATALOG, QUANTIZATIONS } from './catalog.js';

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function round(value, digits = 1) {
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

function activeParams(model) {
  return model.activeParamsB || model.paramsB;
}

function useCaseAlignment(model, useCase) {
  const embeddingOnly = model.useCases.includes('embedding') && model.useCases.length <= 2 && !model.useCases.includes('chat');
  if (useCase !== 'embedding' && embeddingOnly) return 22;
  if (!useCase || useCase === 'general') return 74;
  if (model.useCases.includes(useCase)) return 100;
  if (useCase === 'agent' && model.useCases.includes('coding')) return 78;
  if (useCase === 'reasoning' && model.useCases.includes('coding')) return 76;
  if (useCase === 'chat' && model.useCases.includes('writing')) return 76;
  return 52;
}

function hardwareSummary(hardware) {
  const ramGb = Number(hardware?.memory?.totalGb || hardware?.ramGb || 0);
  const freeRamGb = Number(hardware?.memory?.freeGb || 0);
  const cpuCores = Number(hardware?.cpu?.cores || hardware?.cpuCores || 1);
  const gpus = hardware?.gpu?.gpus || [];
  const vramGb = Number(
    hardware?.gpu?.totalVramGb ?? hardware?.vramGb ?? gpus.reduce((sum, gpu) => sum + Number(gpu.memoryGb || 0), 0),
  );
  const primaryGpu = gpus[0] || null;
  const hasSharedGpu = Boolean(primaryGpu?.sharedMemory || primaryGpu?.vendor === 'Apple');
  return {
    ramGb,
    freeRamGb,
    cpuCores,
    vramGb,
    primaryGpu,
    hasSharedGpu,
  };
}

export function estimateMemory(model, quant, contextTokens = 8192) {
  const weightGb = (model.paramsB * quant.bitsPerWeight) / 8;
  const modelOverheadGb = Math.max(0.25, weightGb * 0.08);
  const runtimeOverheadGb = model.paramsB < 2 ? 0.35 : 0.65;
  const kvCacheGb = Math.max(0.08, (contextTokens / 8192) * Math.sqrt(activeParams(model)) * 0.22);
  const totalGb = weightGb + modelOverheadGb + runtimeOverheadGb + kvCacheGb;
  return {
    weightGb: round(weightGb),
    kvCacheGb: round(kvCacheGb),
    overheadGb: round(modelOverheadGb + runtimeOverheadGb),
    totalGb: round(totalGb),
  };
}

function selectRunMode(memoryGb, hardwareInfo) {
  const ramBudget = hardwareInfo.ramGb * 0.78;
  const usefulGpu = hardwareInfo.hasSharedGpu || hardwareInfo.vramGb >= 4;
  const vramBudget = hardwareInfo.hasSharedGpu
    ? Math.min(hardwareInfo.ramGb * 0.68, hardwareInfo.vramGb || hardwareInfo.ramGb * 0.68)
    : usefulGpu
      ? hardwareInfo.vramGb * 0.9
      : 0;
  const splitBudget = vramBudget + ramBudget * 0.35;

  if (usefulGpu && hardwareInfo.vramGb > 0 && memoryGb <= vramBudget) {
    const headroomGb = vramBudget - memoryGb;
    return {
      id: hardwareInfo.hasSharedGpu ? 'unified-gpu' : 'full-gpu',
      label: hardwareInfo.hasSharedGpu ? 'Unified GPU' : 'Full GPU',
      fit: true,
      fitScore: clamp(78 + (headroomGb / Math.max(1, memoryGb)) * 25, 72, 100),
      headroomGb,
      budgetGb: vramBudget,
    };
  }

  if (usefulGpu && !hardwareInfo.hasSharedGpu && hardwareInfo.vramGb > 0 && memoryGb <= splitBudget) {
    const headroomGb = splitBudget - memoryGb;
    return {
      id: 'gpu-split',
      label: 'GPU/RAM Split',
      fit: true,
      fitScore: clamp(62 + (headroomGb / Math.max(1, memoryGb)) * 18, 56, 82),
      headroomGb,
      budgetGb: splitBudget,
    };
  }

  if (memoryGb <= ramBudget) {
    const headroomGb = ramBudget - memoryGb;
    return {
      id: 'cpu',
      label: 'CPU',
      fit: true,
      fitScore: clamp(48 + (headroomGb / Math.max(1, memoryGb)) * 22, 42, 72),
      headroomGb,
      budgetGb: ramBudget,
    };
  }

  const closestBudget = Math.max(vramBudget, splitBudget, ramBudget);
  return {
    id: 'too-large',
    label: 'Too Large',
    fit: false,
    fitScore: clamp((closestBudget / Math.max(memoryGb, 1)) * 40, 0, 42),
    headroomGb: closestBudget - memoryGb,
    budgetGb: closestBudget,
  };
}

function gpuBaseSpeed(hardwareInfo, modeId) {
  if (modeId === 'cpu' || modeId === 'too-large') return Math.max(3, hardwareInfo.cpuCores * 1.2);

  const gpuName = hardwareInfo.primaryGpu?.name?.toLowerCase() || '';
  const vendor = hardwareInfo.primaryGpu?.vendor || 'Unknown';
  const vram = hardwareInfo.vramGb;
  let base = 24;
  if (vram >= 48) base = 150;
  else if (vram >= 24) base = 108;
  else if (vram >= 16) base = 78;
  else if (vram >= 12) base = 58;
  else if (vram >= 8) base = 42;
  else if (vram > 0) base = 24;

  if (vendor === 'Apple') base *= 0.72;
  if (vendor === 'Intel') base *= 0.42;
  if (vendor === 'AMD') base *= 0.86;
  if (/4090|5090|6000 ada|a100|h100|h200|b200/.test(gpuName)) base *= 1.25;
  if (/3060|4060/.test(gpuName)) base *= 0.88;
  if (modeId === 'gpu-split') base *= 0.44;
  if (modeId === 'unified-gpu') base *= 0.82;
  return base;
}

function estimateTokensPerSecond(model, quant, mode, hardwareInfo) {
  if (!mode.fit) return 0;
  const params = activeParams(model);
  const base = gpuBaseSpeed(hardwareInfo, mode.id);
  const sizePenalty = Math.max(0.2, (params / 7) ** 0.85);
  const moeBoost = model.activeParamsB ? 1.12 : 1;
  return round((base * quant.speedFactor * moeBoost) / sizePenalty, 1);
}

function contextScore(model, requestedContext) {
  if (model.contextTokens >= requestedContext) {
    const headroom = model.contextTokens / Math.max(requestedContext, 1);
    return clamp(72 + Math.log2(headroom) * 8, 72, 100);
  }
  return clamp((model.contextTokens / Math.max(requestedContext, 1)) * 64, 8, 64);
}

function qualityScore(model, quant, useCase) {
  const aligned = useCaseAlignment(model, useCase);
  let specialistBonus = 0;
  if (useCase === 'coding' && model.family.toLowerCase().includes('coder')) specialistBonus += 20;
  if (useCase === 'reasoning' && /deepseek|phi|qwen/i.test(model.family)) specialistBonus += 4;
  if (useCase === 'multilingual' && /qwen|yi|bge/i.test(model.family)) specialistBonus += 4;
  if (useCase === 'embedding' && model.family === 'Embedding') specialistBonus += 8;

  const score = model.quality - quant.qualityPenalty + specialistBonus + (aligned - 74) * 0.12;
  return clamp(score, 0, 100);
}

function speedScore(tokensPerSecond) {
  if (!tokensPerSecond) return 0;
  return clamp((Math.log2(tokensPerSecond + 1) / Math.log2(121)) * 100, 0, 100);
}

function quantSuitabilityScore(quant) {
  const preference = {
    Q2_K: 54,
    Q3_K_M: 72,
    Q4_K_M: 94,
    Q5_K_M: 98,
    Q6_K: 92,
    Q8_0: 84,
    F16: 68,
  };
  return preference[quant.id] || 75;
}

export function evaluateModel(model, hardware, options = {}) {
  const contextTokens = options.contextTokens || 8192;
  const useCase = options.useCase || 'general';
  const hardwareInfo = hardwareSummary(hardware);

  const candidates = QUANTIZATIONS.map((quant) => {
    const memory = estimateMemory(model, quant, contextTokens);
    const mode = selectRunMode(memory.totalGb, hardwareInfo);
    const tps = estimateTokensPerSecond(model, quant, mode, hardwareInfo);
    const fit = mode.fitScore;
    const quality = qualityScore(model, quant, useCase);
    const speed = speedScore(tps);
    const context = contextScore(model, contextTokens);
    const alignment = useCaseAlignment(model, useCase);
    const quantSuitability = quantSuitabilityScore(quant);
    let score = fit * 0.32 + quality * 0.3 + speed * 0.14 + context * 0.1 + alignment * 0.08 + quantSuitability * 0.06;
    if (!mode.fit) score = Math.min(score, 48);
    if (context < 65) score -= 8;

    return {
      model,
      quant,
      memory,
      mode,
      tokensPerSecond: tps,
      scores: {
        total: round(clamp(score, 0, 100), 1),
        fit: round(fit, 1),
        quality: round(quality, 1),
        speed: round(speed, 1),
        context: round(context, 1),
        alignment: round(alignment, 1),
      },
    };
  });

  const fitting = candidates.filter((candidate) => candidate.mode.fit);
  const pool = fitting.length ? fitting : candidates;
  return pool.sort((a, b) => b.scores.total - a.scores.total)[0];
}

export function recommendModels(hardware, options = {}) {
  const top = options.top || 12;
  const sort = options.sort || 'score';
  const evaluations = MODEL_CATALOG.map((model) => evaluateModel(model, hardware, options));

  const sorted = evaluations.sort((a, b) => {
    if (sort === 'fit') return b.scores.fit - a.scores.fit;
    if (sort === 'quality') return b.scores.quality - a.scores.quality;
    if (sort === 'speed') return b.scores.speed - a.scores.speed;
    if (sort === 'memory') return a.memory.totalGb - b.memory.totalGb;
    return b.scores.total - a.scores.total;
  });

  return sorted.slice(0, top);
}

export function explainRecommendation(evaluation) {
  const reasons = [];
  const { model, quant, memory, mode, tokensPerSecond } = evaluation;
  if (mode.fit) {
    reasons.push(`${mode.label} fit with ${Math.max(0, mode.headroomGb).toFixed(1)} GB headroom`);
  } else {
    reasons.push(`Needs about ${memory.totalGb.toFixed(1)} GB, above the current safe budget`);
  }
  reasons.push(`${quant.label} uses about ${memory.totalGb.toFixed(1)} GB including KV cache`);
  if (tokensPerSecond > 0) reasons.push(`Estimated generation speed is ${tokensPerSecond.toFixed(1)} tok/s`);
  if (model.activeParamsB) reasons.push(`MoE compute uses about ${model.activeParamsB}B active parameters`);
  return reasons;
}
