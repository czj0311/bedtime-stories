/* ===== 助眠音：多层次雨声（Web Audio 纯合成）=====
   无版权、离线可用、不依赖音频文件。
   参考高播放量助眠雨声的声音结构：细雨铺底 + 雨丝中频 +
   随机雨滴细节 + 温和低频包裹 + 缓慢起伏，久听不累耳。
   比单层白噪声过带通（沙沙声）自然得多。
   对外 API 保持兼容：startAmbient(kind) / stopAmbient / setAmbientVolume /
   updateAmbientUI / ambient.playing，供 8-timer、10-events 调用。 */
const ambient = {
  ctx: null, master: null, layerGains: [], lfos: [], sources: [],
  dropTimer: null, kind: null, playing: false, starting: false
};

const RAIN_KIND = 'rain';

function ambientVol() {
  const v = $('#ambVolume');
  return v ? Number(v.value) / 100 : 0.5;
}

/* --- 噪声源：粉红 / 棕 / 白，均生成独立左右声道，制造空间宽度 --- */
function makeNoise(ctx, color, seconds) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * (seconds || 4)));
  const buf = ctx.createBuffer(2, len, ctx.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    if (color === 'pink') {
      // Paul Kellet 滤波器：1/f 谱，比白噪声柔和，更接近真实落雨
      let b0 = 0, b1 = 0, b2 = 0, b3 = 0, b4 = 0, b5 = 0, b6 = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        b0 = 0.99886 * b0 + w * 0.0555179;
        b1 = 0.99332 * b1 + w * 0.0750759;
        b2 = 0.96900 * b2 + w * 0.1538520;
        b3 = 0.86650 * b3 + w * 0.3104856;
        b4 = 0.55000 * b4 + w * 0.5329522;
        b5 = -0.7616 * b5 - w * 0.0168980;
        d[i] = (b0 + b1 + b2 + b3 + b4 + b5 + b6 + w * 0.5362) * 0.11;
        b6 = w * 0.115926;
      }
    } else if (color === 'brown') {
      let last = 0;
      for (let i = 0; i < len; i++) {
        const w = Math.random() * 2 - 1;
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.2;
      }
    } else {
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    }
  }
  return buf;
}

/* 单个雨滴的短促脉冲（带通噪声 + 快衰减包络） */
function playDrop(ctx, dest, buf, when) {
  const src = ctx.createBufferSource();
  src.buffer = buf;
  const bp = ctx.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1200 + Math.random() * 2800;
  bp.Q.value = 1.2 + Math.random() * 3;
  const g = ctx.createGain();
  const peak = 0.05 + Math.random() * 0.07;
  g.gain.setValueAtTime(0.0001, when);
  g.gain.linearRampToValueAtTime(peak, when + 0.003);
  g.gain.exponentialRampToValueAtTime(0.0001, when + 0.04 + Math.random() * 0.06);
  let tail = g;
  if (ctx.createStereoPanner) {
    const pan = ctx.createStereoPanner();
    pan.pan.value = Math.random() * 1.6 - 0.8;
    g.connect(pan); tail = pan;
  }
  src.connect(bp); bp.connect(g); tail.connect(dest);
  src.start(when);
  src.stop(when + 0.2);
}

function makeDropBuffer(ctx) {
  const len = Math.floor(ctx.sampleRate * 0.16);
  const b = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  return b;
}

function updateAmbientUI() {
  $$('.amb-btn').forEach(btn => {
    btn.classList.toggle('is-on', ambient.playing && btn.dataset.kind === RAIN_KIND);
  });
}

async function startAmbient(kind) {
  // 再次点当前项 = 关闭（保留旧调用签名，kind 忽略）
  if (ambient.playing || ambient.starting) { stopAmbient(); return; }
  ambient.starting = true;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('no webaudio');
    if (!ambient.ctx) ambient.ctx = new AC();
    const ctx = ambient.ctx;
    await ctx.resume();
    stopAmbient(true);
    ambient.starting = false;

    const master = ctx.createGain();
    master.gain.value = 0;
    // 轻度压限：多层叠加时防止偶尔削波
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 20;
    comp.ratio.value = 4; comp.attack.value = 0.01; comp.release.value = 0.25;
    master.connect(comp); comp.connect(ctx.destination);

    const layerGains = [];
    const lfos = [];
    const sources = [];

    // 层1：细雨铺底（粉红噪声低通）——柔和连续的"声音毛毯"
    const bed = ctx.createBufferSource();
    bed.buffer = makeNoise(ctx, 'pink', 6); bed.loop = true;
    const bedLP = ctx.createBiquadFilter();
    bedLP.type = 'lowpass'; bedLP.frequency.value = 1100; bedLP.Q.value = 0.2;
    const bedGain = ctx.createGain(); bedGain.gain.value = 0.5;
    bed.connect(bedLP); bedLP.connect(bedGain); bedGain.connect(master);
    bed.start(); sources.push(bed); layerGains.push(bedGain);
    // 极缓慢起伏，模拟雨势变化
    const bedLfo = ctx.createOscillator(); bedLfo.frequency.value = 0.045;
    const bedLfoGain = ctx.createGain(); bedLfoGain.gain.value = 0.12;
    bedLfo.connect(bedLfoGain); bedLfoGain.connect(bedGain.gain);
    bedLfo.start(); lfos.push(bedLfo);

    // 层2：雨丝（白噪声带通）——密集落点的沙沙，但压低、柔化
    const hiss = ctx.createBufferSource();
    hiss.buffer = makeNoise(ctx, 'white', 5); hiss.loop = true;
    const hissBP = ctx.createBiquadFilter();
    hissBP.type = 'bandpass'; hissBP.frequency.value = 3200; hissBP.Q.value = 0.35;
    const hissGain = ctx.createGain(); hissGain.gain.value = 0.16;
    hiss.connect(hissBP); hissBP.connect(hissGain); hissGain.connect(master);
    hiss.start(); sources.push(hiss); layerGains.push(hissGain);

    // 层3：远处低频雨幕（棕噪声低通）——包裹感，掩蔽环境杂音
    const rumble = ctx.createBufferSource();
    rumble.buffer = makeNoise(ctx, 'brown', 6); rumble.loop = true;
    const rumbleLP = ctx.createBiquadFilter();
    rumbleLP.type = 'lowpass'; rumbleLP.frequency.value = 220;
    const rumbleGain = ctx.createGain(); rumbleGain.gain.value = 0.22;
    rumble.connect(rumbleLP); rumbleLP.connect(rumbleGain); rumbleGain.connect(master);
    rumble.start(); sources.push(rumble); layerGains.push(rumbleGain);

    // 层4：随机雨滴——近距离滴答细节，是"真实感"的关键
    const dropBuf = makeDropBuffer(ctx);
    let stopped = false;
    const tick = () => {
      if (stopped || !ambient.playing) return;
      const now = ctx.currentTime;
      const n = 1 + (Math.random() < 0.35 ? 1 : 0);
      for (let i = 0; i < n; i++) playDrop(ctx, master, dropBuf, now + Math.random() * 0.08);
      ambient.dropTimer = setTimeout(tick, 90 + Math.random() * 260);
    };
    ambient._stopDrops = () => { stopped = true; if (ambient.dropTimer) clearTimeout(ambient.dropTimer); };

    Object.assign(ambient, { master, layerGains, lfos, sources, kind: RAIN_KIND, playing: true });
    master.gain.linearRampToValueAtTime(ambientVol(), ctx.currentTime + 1.6);
    tick();
    updateAmbientUI();
  } catch (e) {
    ambient.starting = false;
    toast('助眠音无法开启，请换用较新的浏览器');
  }
}

function stopAmbient(immediate) {
  if (ambient._stopDrops) { ambient._stopDrops(); ambient._stopDrops = null; }
  if (!ambient.ctx || (!ambient.playing && !ambient.master)) return;
  const ctx = ambient.ctx;
  const { master, sources, lfos } = ambient;
  if (master) {
    try {
      master.gain.cancelScheduledValues(ctx.currentTime);
      master.gain.setValueAtTime(master.gain.value, ctx.currentTime);
      master.gain.linearRampToValueAtTime(0.0001, ctx.currentTime + (immediate ? 0.05 : 0.7));
    } catch (e) {}
  }
  setTimeout(() => {
    (sources || []).forEach(s => { try { s.stop(); } catch (e) {} });
    (lfos || []).forEach(s => { try { s.stop(); } catch (e) {} });
  }, immediate ? 80 : 750);
  ambient.playing = false; ambient.starting = false; ambient.kind = null;
  ambient.master = null; ambient.sources = []; ambient.lfos = []; ambient.layerGains = [];
  updateAmbientUI();
}

function setAmbientVolume(v) {
  if (ambient.master && ambient.ctx) {
    ambient.master.gain.setTargetAtTime(v, ambient.ctx.currentTime, 0.12);
  }
}
