// 跟读：MediaRecorder 录音回放 + 浏览器语音识别（SpeechRecognition）评分。录音只在本机内存里，不上传、不保存到磁盘。
// 每次跟读都独立评分，不限次数；上一轮的识别器/麦克风必须先中止，新一轮在用户点击的同步调用栈里 start()。
// 不能先 await getUserMedia 再 start 识别：第一次常因权限框的点击还能出分，第二次权限已有，await 之后手势失效，
// Safari/Chrome 会静默失败或抛错，表现为“第一次有评分、第二次没有评分”。
//
// v1.14.1 iPhone（iOS Safari / 主屏幕 App）重复跟读失败的修复：
//  ① 麦克风流只开一次、之后一直复用，每次停止跟读不再 stop() 音轨。iOS 上反复关闭再打开麦克风，采集单元可能停在
//     “以为还在运行”的状态（WebKit bug 326069 / 204106），之后的录音是空的、识别收不到声音。
//  ② 同时用 Web Audio 从同一条麦克风流直接采集 PCM，停止时编码成 WAV。iOS 的 MediaRecorder 在播放过音频之后
//     可能悄悄给出 0 字节（WebKit bug 305827），这时回放改用 WAV，<audio> 不再显示“错误”。
//  ③ 浏览器识别这次没听到文字、但录音里确实有声音时，改用录音本身转写评分：优先已下载的本机 Whisper，
//     其次用户自己配置的 AI 转写接口（都不上传到别处、不额外下载模型）。
//  ④ 停止时等 dataavailable 真正到达再拼 Blob；录音为空时不生成坏的播放地址，界面如实提示。
import { compareWords } from './textproc.js';
export const ASR_LABEL = '浏览器识别，仅供参考';
export const asrSupported = () => !!(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition);
export const recSupported = () => !!(navigator.mediaDevices?.getUserMedia && globalThis.MediaRecorder);

/** iPhone / iPad（含 iPadOS 桌面 UA、主屏幕 App）。测试可用 globalThis.__zzxIOS 强制指定。 */
export function isIOS() {
  if (typeof globalThis.__zzxIOS === 'boolean') return globalThis.__zzxIOS;
  const nav = globalThis.navigator || {};
  return /iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
}

function pickMime() {
  const c = ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus'];
  return c.find(t => MediaRecorder.isTypeSupported?.(t)) || '';
}

/** 从 SpeechRecognitionResultList 取出全部识别文本（不用 for...of，旧版 Safari 上这个对象可能不可迭代）。 */
export function collectTranscript(results) {
  if (!results) return '';
  let t = '';
  for (let i = 0; i < results.length; i++) {
    const alt = results[i] && results[i][0];
    if (alt && alt.transcript) t += alt.transcript + ' ';
  }
  return t.trim();
}

/** 16 位单声道 PCM WAV（iPhone 上 <audio> 能稳定播放的格式）。 */
export function encodeWav(pcm, sr) {
  const b = new ArrayBuffer(44 + pcm.length * 2), v = new DataView(b);
  const w = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
  w(0, 'RIFF'); v.setUint32(4, 36 + pcm.length * 2, true); w(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, sr, true); v.setUint32(28, sr * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); w(36, 'data'); v.setUint32(40, pcm.length * 2, true);
  for (let i = 0; i < pcm.length; i++) { const x = Math.max(-1, Math.min(1, pcm[i])); v.setInt16(44 + i * 2, x < 0 ? x * 0x8000 : x * 0x7fff, true); }
  return new Blob([b], { type: 'audio/wav' });
}

function mergeChunks(chunks) {
  const n = chunks.reduce((a, c) => a + c.length, 0); const out = new Float32Array(n); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}
function resample(pcm, from, to) {
  if (!pcm || from === to) return pcm;
  const n = Math.max(1, Math.round(pcm.length * to / from)), out = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = i * from / to, j = Math.floor(x), f = x - j; out[i] = (pcm[j] || 0) * (1 - f) + (pcm[j + 1] ?? pcm[j] ?? 0) * f; }
  return out;
}
/** 声音强度：peak 峰值、rms 均方根。用来判断录音里有没有声音。 */
export function levelOf(pcm) {
  if (!pcm || !pcm.length) return { peak: 0, rms: 0 };
  let peak = 0, sum = 0;
  for (let i = 0; i < pcm.length; i++) { const a = Math.abs(pcm[i]); if (a > peak) peak = a; sum += pcm[i] * pcm[i]; }
  return { peak, rms: Math.sqrt(sum / pcm.length) };
}
const hasVoice = lv => !!lv && lv.peak > 0.01 && lv.rms > 0.0015;

// ---------------- 麦克风流 ----------------
let sharedStream = null; // iOS：跨多次跟读复用的麦克风流
const trackOf = s => s?.getAudioTracks?.()[0] || s?.getTracks?.()[0] || null;
const streamUsable = s => { const t = trackOf(s); return !!t && t.readyState === 'live' && !t.muted; };
const stopTracks = s => { try { s?.getTracks().forEach(t => t.stop()); } catch { } };

function micConstraints() { return { audio: true }; }

/** 在点击的同步栈里调用。iOS 上已有可用的流就直接复用。 */
function requestMic() {
  if (isIOS() && streamUsable(sharedStream)) return Promise.resolve(sharedStream);
  if (sharedStream) { stopTracks(sharedStream); sharedStream = null; }
  return navigator.mediaDevices.getUserMedia(micConstraints()).then(s => { if (isIOS()) sharedStream = s; return s; });
}

/** 释放复用的麦克风（离开页面时）。 */
export function releaseMic() { if (sharedStream) { stopTracks(sharedStream); sharedStream = null; } }

// ---------------- Web Audio 直接采集 PCM（MediaRecorder 的备份） ----------------
let audioCtx = null;
function getCtx() {
  const AC = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!AC) return null;
  if (!audioCtx || audioCtx.state === 'closed') { try { audioCtx = new AC(); } catch { audioCtx = null; } }
  return audioCtx;
}
/** 必须在用户点击里调用：iOS 上 AudioContext 要在手势中 resume 才会运行。 */
function primeCtx() {
  const ctx = getCtx();
  if (ctx && ctx.state !== 'running') { try { ctx.resume()?.catch?.(() => { }); } catch { } }
  if (ctx) loadWorklet(ctx); // 提前加载采集模块，第一次跟读也能从开头录到
  return ctx;
}
// 用 AudioWorklet 采集；不用 ScriptProcessor：实测它开始后约 1 秒才送出第一块数据，会丢掉开头。
const WORKLET_SRC = `class ZzxCap extends AudioWorkletProcessor{constructor(){super();this.on=true;this.port.onmessage=e=>{if(e.data==='stop')this.on=false;};}process(inputs){const ch=inputs[0]&&inputs[0][0];if(this.on&&ch&&ch.length)this.port.postMessage(ch.slice(0));return true;}}registerProcessor('zzx-shadow-cap',ZzxCap);`;
let workletReady = null;
function loadWorklet(ctx) {
  if (!ctx.audioWorklet || !globalThis.AudioWorkletNode) return Promise.resolve(false);
  if (!workletReady || workletReady.ctx !== ctx) {
    const url = URL.createObjectURL(new Blob([WORKLET_SRC], { type: 'text/javascript' }));
    const p = ctx.audioWorklet.addModule(url).then(() => true, () => false).finally(() => { try { URL.revokeObjectURL(url); } catch { } });
    p.ctx = ctx; workletReady = p;
  }
  return workletReady;
}
function startPcm(stream) {
  const ctx = getCtx();
  if (!ctx) return null;
  const cap = { ctx, chunks: [], active: true, sampleRate: ctx.sampleRate, nodes: [], port: null };
  const mute = ctx.createGain(); mute.gain.value = 0; // 不能把麦克风接到扬声器，否则会啸叫
  cap.mute = mute;
  const attachWorklet = () => {
    const src = ctx.createMediaStreamSource(stream);
    const node = new AudioWorkletNode(ctx, 'zzx-shadow-cap', { numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1] });
    node.port.onmessage = ev => { if (cap.active && ev.data && ev.data.length) cap.chunks.push(ev.data); };
    src.connect(node); node.connect(mute); mute.connect(ctx.destination);
    cap.nodes.push(src, node); cap.port = node.port; cap.mode = 'worklet';
  };
  const attachScript = () => {
    if (!ctx.createScriptProcessor) return;
    const src = ctx.createMediaStreamSource(stream);
    const proc = ctx.createScriptProcessor(4096, 1, 1);
    proc.onaudioprocess = ev => { if (cap.active) cap.chunks.push(new Float32Array(ev.inputBuffer.getChannelData(0))); };
    src.connect(proc); proc.connect(mute); mute.connect(ctx.destination);
    cap.nodes.push(src, proc); cap.mode = 'script';
  };
  try {
    if (ctx.audioWorklet && globalThis.AudioWorkletNode) {
      cap.ready = loadWorklet(ctx).then(ok => {
        if (!cap.active) return;
        try { if (ok) attachWorklet(); else attachScript(); } catch { try { attachScript(); } catch { } }
      });
    } else attachScript();
  } catch { try { attachScript(); } catch { } }
  if (ctx.state !== 'running') { try { ctx.resume()?.catch?.(() => { }); } catch { } }
  return cap;
}
async function stopPcm(cap) {
  if (!cap) return null;
  if (cap.ready) { try { await Promise.race([cap.ready, new Promise(r => setTimeout(r, 2500))]); } catch { } }
  // 让最后一块数据从音频线程送到主线程
  if (cap.chunks.length || cap.mode === 'worklet') await new Promise(r => setTimeout(r, 60));
  cap.active = false;
  try { cap.port?.postMessage('stop'); } catch { }
  try { for (const n of cap.nodes) { n.onaudioprocess = null; n.disconnect(); } cap.mute.disconnect(); } catch { }
  return { pcm: mergeChunks(cap.chunks), sampleRate: cap.sampleRate };
}

// ---------------- 会话 ----------------
let live = null; // 当前或尚未释放完的会话

function killSession(s) {
  if (!s) return;
  s.killed = true;
  try { s.recog?.abort ? s.recog.abort() : s.recog?.stop(); } catch { }
  try { if (s.rec && s.rec.state !== 'inactive') s.rec.stop(); } catch { }
  try { Promise.resolve(stopPcm(s.cap)).catch(() => { }); } catch { }
  if (!(isIOS() && s.stream && s.stream === sharedStream)) stopTracks(s.stream);
}

/** 中止正在进行的跟读（关面板、换一句、被打断时用），不评分。 */
export async function abortLiveShadowing() {
  const s = live; live = null;
  if (!s) return;
  killSession(s);
  await Promise.race([s.done || Promise.resolve(), new Promise(r => setTimeout(r, 400))]);
}

const micErr = e => e?.name === 'NotAllowedError' ? '麦克风权限被拒绝。请在浏览器/系统设置里允许本站使用麦克风后重试。' : '无法打开麦克风：' + (e?.message || e);

/** 浏览器识别没听到时，用录音本身转写：已下载的本机 Whisper → 用户自己的 AI 转写接口。都不可用时返回 ''。 */
async function transcribeRecording(pcm16k, lang) {
  if (!pcm16k || !pcm16k.length) return { text: '', source: null };
  let T;
  try { T = await import('./transcribe.js'); } catch { return { text: '', source: null }; }
  const join = segs => T.cleanText((segs || []).map(s => s.text || '').join(' '));
  try {
    if (await T.isCached('fast')) {
      const r = await T.transcribeLocal(pcm16k, { modelKey: 'fast' });
      const t = join(r.segs); if (t) return { text: t, source: 'local' };
    }
  } catch { }
  try {
    const ai = await import('./ai.js');
    if (ai.hasOwnKey?.()) {
      const r = await T.transcribeApi(pcm16k);
      const t = join(r.segs); if (t) return { text: t, source: 'ai' };
    }
  } catch { }
  return { text: '', source: null };
}

async function decodeBlobToPcm(blob) {
  const ctx = getCtx();
  if (!ctx || !blob?.size) return null;
  try {
    const buf = await blob.arrayBuffer();
    const ab = await new Promise((res, rej) => { const p = ctx.decodeAudioData(buf, res, rej); if (p?.then) p.then(res, rej); });
    const ch = ab.getChannelData(0);
    return { pcm: resample(ch, ab.sampleRate, 16000) };
  } catch { return null; }
}

/** 开始一次跟读。返回 {stop(): Promise<{url, blob, transcript|null, asr:boolean, error?, source?, empty?:boolean, level?}>}。 */
export async function startShadowing({ lang = 'en-US', useAsr = true, transcribe } = {}) {
  if (!recSupported()) throw new Error('此浏览器不支持录音');

  // 同步中止上一轮，但不在这里 await，以免丢掉这次点击的用户手势。
  const prev = live; live = null;
  if (prev) killSession(prev);

  // 在用户点击的同步栈里发起录音权限和语音识别（两者都可能要求手势）。
  let um = requestMic();
  um.catch(() => { });
  primeCtx();
  try { if (navigator.audioSession && isIOS()) navigator.audioSession.type = 'play-and-record'; } catch { }

  let transcript = '', asrErr = null, asrOn = false, recog = null, asrEnded = Promise.resolve();
  const SR = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
  if (useAsr && SR) {
    try {
      recog = new SR(); recog.lang = lang; recog.interimResults = true; recog.continuous = true; recog.maxAlternatives = 1;
      asrOn = true;
      asrEnded = new Promise(r => { recog.onend = () => r(); });
      recog.onresult = (e) => { const t = collectTranscript(e.results); if (t) transcript = t; };
      recog.onerror = (e) => { const err = e?.error || String(e || ''); if (err !== 'aborted' && err !== 'no-speech') asrErr = err; };
      recog.start();
    } catch (e) { asrOn = false; asrErr = String(e.message || e); recog = null; }
  }

  if (prev) await Promise.race([prev.done || Promise.resolve(), new Promise(r => setTimeout(r, 400))]);

  let stream;
  try { stream = await um; }
  catch (e) {
    try { stream = await navigator.mediaDevices.getUserMedia(micConstraints()); if (isIOS()) sharedStream = stream; }
    catch (e2) { try { recog?.abort ? recog.abort() : recog?.stop(); } catch { } throw new Error(micErr(e2.name === 'NotAllowedError' ? e2 : e)); }
  }
  // iOS：复用的流如果已经结束/被静音，重新打开一次
  if (isIOS() && !streamUsable(stream)) {
    if (stream === sharedStream) sharedStream = null;
    stopTracks(stream);
    try { stream = await navigator.mediaDevices.getUserMedia(micConstraints()); sharedStream = stream; }
    catch (e) { try { recog?.abort ? recog.abort() : recog?.stop(); } catch { } throw new Error(micErr(e)); }
  }

  const cap = startPcm(stream);

  let rec = null, mime = '', chunks = [], stopped = Promise.resolve();
  try {
    mime = pickMime();
    rec = new MediaRecorder(stream, mime ? { mimeType: mime } : undefined);
    rec.ondataavailable = e => { if (e.data && e.data.size) chunks.push(e.data); };
    stopped = new Promise(r => { rec.onstop = () => r(); });
    rec.onerror = () => { };
    rec.start();
  } catch (e) { rec = null; }

  const session = { recog, rec, stream, cap, t0: performance.now() };
  session.done = Promise.allSettled ? Promise.allSettled([stopped, asrEnded]) : Promise.all([stopped, asrEnded]).catch(() => { });
  live = session;

  return {
    async stop() {
      if (live === session) live = null;
      try { recog?.stop(); } catch { }
      if (rec && rec.state !== 'inactive') { try { rec.stop(); } catch { } }
      if (rec) {
        await Promise.race([stopped, new Promise(r => setTimeout(r, 3000))]);
        // 有的 Safari 版本 onstop 先于 dataavailable：稍等数据到达
        for (let i = 0; i < 10 && !chunks.length; i++) await new Promise(r => setTimeout(r, 50));
      }
      const pcmRes = await stopPcm(cap);
      if (!(isIOS() && stream === sharedStream)) stopTracks(stream);
      await Promise.race([asrEnded, new Promise(r => setTimeout(r, 1500))]);

      const mrType = (rec && rec.mimeType) || mime || chunks[0]?.type || 'audio/mp4';
      const mrBlob = new Blob(chunks, { type: mrType });
      const pcm = pcmRes?.pcm;
      const level = pcm && pcm.length ? levelOf(pcm) : null;
      const wav = pcm && pcm.length ? encodeWav(pcm, pcmRes.sampleRate) : null;
      // iOS：MediaRecorder 可能给出空文件或损坏文件，优先用直接采集的 WAV；其他平台沿用 MediaRecorder，空了才用 WAV。
      let blob = mrBlob, kind = 'mediarecorder';
      // WAV 只有在覆盖了大部分录音时长时才可信（采集模块首次加载慢时可能只录到后半段）
      const elapsed = (performance.now() - session.t0) / 1000;
      const wavSec = pcm && pcm.length ? pcm.length / pcmRes.sampleRate : 0;
      const wavGood = !!wav && wavSec >= Math.min(elapsed, Math.max(0.3, elapsed * 0.6));
      if (wav && (isIOS() ? (wavGood || !mrBlob.size) : !mrBlob.size)) { blob = wav; kind = 'wav'; }
      const empty = !blob.size;

      let text = asrOn ? transcript : null;
      let source = text ? 'browser' : null;
      if (useAsr && !text && typeof transcribe === 'function' && blob.size) {
        try {
          const t = String(await transcribe(blob, { lang }) || '').trim();
          if (t) { text = t; source = 'ai'; asrOn = true; asrErr = null; }
        } catch (e) { asrErr = asrErr || String(e.message || e); }
      }
      // 浏览器识别这次没出文字，但录音里有声音：用录音转写补评分（iOS 上重复识别收不到声音时尤其需要）
      if (useAsr && !text && !session.killed) {
        let p16 = pcm && pcm.length ? resample(pcm, pcmRes.sampleRate, 16000) : null;
        if (!p16 && mrBlob.size) p16 = (await decodeBlobToPcm(mrBlob))?.pcm || null;
        const lv = p16 ? levelOf(p16) : level;
        if (p16 && hasVoice(lv)) {
          const r = await transcribeRecording(p16, lang);
          if (r.text) { text = r.text; source = r.source; asrOn = true; asrErr = null; }
        }
      }
      return {
        url: empty ? '' : URL.createObjectURL(blob), blob, transcript: asrOn ? text : null, asr: asrOn || !!text, error: asrErr, source,
        empty, kind, level: level || null, mime: blob.type,
      };
    },
  };
}
export function scoreSpeech(reference, transcript) { return compareWords(reference, transcript); }
