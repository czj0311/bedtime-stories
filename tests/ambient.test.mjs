/* 助眠音（多层雨声）回归测试：用轻量 AudioContext 模拟验证结构与算法 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = readFileSync(path.join(root, 'js/3-ambient.js'), 'utf8');

/* 在沙箱里执行 3-ambient.js，注入最小的 DOM / AudioContext 模拟 */
function loadAmbient(overrides = {}) {
  const elements = {
    '#ambVolume': { value: '50' }
  };
  const params = () => ({ value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, setTargetAtTime() {}, cancelScheduledValues() {} });
  const node = () => ({
    connect() {}, disconnect() {}, start() {}, stop() {},
    gain: params(), frequency: params(), Q: params(), threshold: params(),
    knee: params(), ratio: params(), attack: params(), release: params(), pan: params()
  });
  const ctx = {
    sampleRate: 44100,
    currentTime: 0,
    destination: node(),
    resume: async () => {},
    createBuffer(ch, len) {
      const data = Array.from({ length: ch }, () => new Float32Array(len));
      return { getChannelData: i => data[i], length: len };
    },
    createBufferSource: () => node(),
    createBiquadFilter: () => node(),
    createGain: () => node(),
    createDynamicsCompressor: () => node(),
    createOscillator: () => node(),
    createStereoPanner: () => node()
  };
  const sandbox = {
    document: { querySelector: s => elements[s] || null, querySelectorAll: () => [] },
    $$: () => [],
    $: s => elements[s] || null,
    window: { AudioContext: function () { return ctx; } },
    toast: () => {},
    setTimeout: () => 0,
    clearTimeout: () => {},
    Math, Float32Array, Object, Array, Number, Error
  };
  Object.assign(sandbox, overrides);
  const keys = Object.keys(sandbox);
  const fn = new Function(...keys, src + '\nreturn { ambient, startAmbient, stopAmbient, setAmbientVolume, makeNoise };');
  return fn(...keys.map(k => sandbox[k]));
}

test('粉红噪声限幅，避免多层叠加削波', () => {
  const api = loadAmbient();
  const ctx = { sampleRate: 1000, createBuffer: (ch, len) => {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { getChannelData: i => data[i] };
  } };
  const buf = api.makeNoise(ctx, 'pink', 1);
  const d = buf.getChannelData(0);
  assert.equal(d.length, 1000);
  let peak = 0;
  for (const v of d) peak = Math.max(peak, Math.abs(v));
  assert.ok(peak < 1, `粉红噪声峰值应小于 1，实际 ${peak}`);
});

test('噪声生成支持立体声独立声道', () => {
  const api = loadAmbient();
  const ctx = { sampleRate: 1000, createBuffer: (ch, len) => {
    const data = Array.from({ length: ch }, () => new Float32Array(len));
    return { getChannelData: i => data[i] };
  } };
  const buf = api.makeNoise(ctx, 'white', 1);
  assert.equal(buf.getChannelData(0).length, buf.getChannelData(1).length);
  assert.notDeepEqual(Array.from(buf.getChannelData(0).slice(0, 20)), Array.from(buf.getChannelData(1).slice(0, 20)));
});

test('雨声为多层结构：铺底/雨丝/低频 + 随机雨滴调度', async () => {
  const api = loadAmbient();
  await api.startAmbient('rain');
  assert.equal(api.ambient.playing, true);
  assert.equal(api.ambient.kind, 'rain');
  assert.equal(api.ambient.layerGains.length, 3, '应有 3 个持续噪声层');
  assert.ok(api.ambient.sources.length >= 3, '应有 3 个持续噪声源');
  assert.ok(typeof api.ambient._stopDrops === 'function', '应有雨滴调度清理器');
  api.stopAmbient(true);
  assert.equal(api.ambient.playing, false);
  assert.ok(!api.ambient._stopDrops, '停止后应清理雨滴调度');
});

test('页面仅上线雨声一种助眠音', () => {
  const html = readFileSync(path.join(root, 'index.html'), 'utf8');
  const group = html.match(/<div class="amb-group">([\s\S]*?)<\/div>/);
  assert.ok(group, '找不到助眠音按钮组');
  const kinds = [...group[1].matchAll(/data-kind="([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(kinds, ['rain'], `应只保留雨声，实际 ${JSON.stringify(kinds)}`);
});
