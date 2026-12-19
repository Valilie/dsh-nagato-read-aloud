import { randomUUID } from 'node:crypto';

export const name = 'nagato-read-aloud';
export const inject = ['webServer'];

const ROUTE = '/__nagato-read-aloud/synthesize';
const GRADIO = 'https://tts.haruyuki.cn/gradio_api';
const CHARACTER = '长门有希（正常时间线）';
const PRESET = '01_平静';
const MAX_TEXT_LENGTH = 8000;
const MAX_REQUEST_BYTES = 256 * 1024;
const MAX_AUDIO_BYTES = 80 * 1024 * 1024;
const PRESET_TTL_MS = 15 * 60 * 1000;
const PRESET_TIMEOUT_MS = 45000;
const TTS_TIMEOUT_MS = 240000;

class SpeechError extends Error {
  constructor(code, status) {
    super(code);
    this.name = 'SpeechError';
    this.code = code;
    this.status = status;
  }
}

function debugLog(...args) {
  if (process.env.DSH_NAGATO_DEBUG === '1') console.error('[nagato-read-aloud]', ...args);
}

function httpError(status) {
  if (status === 429) return new SpeechError('RATE_LIMITED', 429);
  return new SpeechError('UPSTREAM_UNAVAILABLE', 502);
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on('data', (chunk) => {
      if (tooLarge) return;
      size += chunk.length;
      if (size > MAX_REQUEST_BYTES) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(chunk);
    });
    req.once('end', () => {
      if (tooLarge) {
        reject(new SpeechError('TEXT_TOO_LONG', 413));
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      } catch {
        reject(new SpeechError('INVALID_REQUEST', 400));
      }
    });
    req.once('error', () => reject(new SpeechError('INVALID_REQUEST', 400)));
  });
}

function sendJson(res, status, code, extraHeaders = {}) {
  if (res.destroyed || res.writableEnded) return;
  const body = JSON.stringify({ code });
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(body)),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...extraHeaders,
  });
  res.end(body);
}

async function* sseEvents(response) {
  if (!response.body) throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      while (true) {
        const boundary = /\r?\n\r?\n/.exec(buffer);
        if (!boundary || boundary.index === undefined) break;
        const raw = buffer.slice(0, boundary.index);
        buffer = buffer.slice(boundary.index + boundary[0].length);
        let event = '';
        const data = [];
        for (const line of raw.split(/\r?\n/)) {
          if (line.startsWith('event:')) event = line.slice(6).trim();
          else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
        }
        if (data.length > 0) yield { event, data: data.join('\n') };
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function upstreamFetch(url, init, timeoutMs) {
  const timeout = AbortSignal.timeout(timeoutMs);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  return fetch(url, { ...init, signal });
}

// GPT-SoVITS' preset references are kept in a stateful Gradio session. Joining
// the character and then selecting the calm preset returns the reference clip
// and its Japanese transcript; these stay in memory and are never downloaded.
async function joinQueue(data, fnIndex, hash, timeoutMs) {
  let response;
  try {
    response = await upstreamFetch(`${GRADIO}/queue/join`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data,
        event_data: null,
        fn_index: fnIndex,
        trigger_id: null,
        session_hash: hash,
      }),
    }, timeoutMs);
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new SpeechError('GATEWAY_TIMEOUT', 504);
    }
    throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  }
  debugLog('queue join', fnIndex, response.status);
  if (!response.ok) throw httpError(response.status);
  let eventId;
  try {
    eventId = (await response.json()).event_id;
  } catch {
    throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  }
  if (!eventId) throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  debugLog('queue event', fnIndex, eventId);

  let stream;
  try {
    stream = await upstreamFetch(
      `${GRADIO}/queue/data?session_hash=${encodeURIComponent(hash)}`,
      { headers: { Accept: 'text/event-stream' } },
      timeoutMs,
    );
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new SpeechError('GATEWAY_TIMEOUT', 504);
    }
    throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  }
  if (!stream.ok) throw httpError(stream.status);

  try {
    for await (const event of sseEvents(stream)) {
      let payload;
      try {
        payload = JSON.parse(event.data);
      } catch {
        continue;
      }
      if (payload.event_id && payload.event_id !== eventId) continue;
      if (payload.msg === 'process_completed') {
        if (payload.success === true || (payload.success === undefined && payload.output)) {
          debugLog('queue completed', fnIndex);
          return payload.output;
        }
        debugLog('queue failed', fnIndex, payload.output);
        throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
      }
      if (payload.msg === 'unexpected_error' || payload.msg === 'close_stream') {
        debugLog('queue disconnected', fnIndex, payload.msg);
        throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
      }
    }
  } catch (error) {
    if (error instanceof SpeechError) throw error;
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      throw new SpeechError('GATEWAY_TIMEOUT', 504);
    }
    throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  }
  throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
}

async function callTts(text, preset, signal) {
  const args = {
    sovits_path: 'SoVITS_weights_v2ProPlus/Nagato_Normal_20250620_e12_s72.pth',
    gpt_path: 'GPT_weights_v2ProPlus/Nagato_Normal_20250620-e10.ckpt',
    // The endpoint expects the FileData object returned by the preset step,
    // not only its URL string.
    ref_wav_path: preset.refFile,
    prompt_text: preset.prompt,
    prompt_language: '日文',
    text,
    text_language: '中文',
    how_to_cut: '按中文句号。切',
    top_k: 15,
    top_p: 1,
    temperature: 1,
    ref_free: false,
    speed: 1,
    if_freeze: false,
    inp_refs: null,
    sample_steps: 32,
    if_sr: false,
    pause_second: 0.3,
  };

  let submitted;
  try {
    submitted = await upstreamFetch(`${GRADIO}/call/v2/get_tts_wav_webui`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      signal,
    }, TTS_TIMEOUT_MS);
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new SpeechError('GATEWAY_TIMEOUT', 504);
    throw error;
  }
  debugLog('tts submit', submitted.status);
  if (!submitted.ok) throw httpError(submitted.status);
  let eventId;
  try {
    eventId = (await submitted.json()).event_id;
  } catch {
    throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  }
  if (!eventId) throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  debugLog('tts event', eventId);

  let stream;
  try {
    stream = await upstreamFetch(`${GRADIO}/call/get_tts_wav_webui/${eventId}`, { signal }, TTS_TIMEOUT_MS);
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new SpeechError('GATEWAY_TIMEOUT', 504);
    throw error;
  }
  if (!stream.ok) throw httpError(stream.status);
  debugLog('tts stream', stream.status);

  let sse;
  try {
    sse = await stream.text();
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new SpeechError('GATEWAY_TIMEOUT', 504);
    throw error;
  }
  let result = null;
  let lastEvent = '';
  for (const block of sse.split(/\r?\n\r?\n/)) {
    let event = '';
    const data = [];
    for (const line of block.split(/\r?\n/)) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).trim());
    }
    if (event === 'error') {
      const raw = data.join('\n');
      debugLog('tts error event', raw.slice(0, 500));
      if (raw.includes('429') || raw.toLowerCase().includes('too many')) {
        throw new SpeechError('RATE_LIMITED', 429);
      }
      throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
    }
    if (event === 'complete') {
      debugLog('tts complete event');
      try {
        result = JSON.parse(data.join('\n'));
      } catch {
        throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
      }
    }
  }
  const audioUrl = result?.[0]?.url;
  debugLog('tts result', result?.[0]?.url, result?.[0]?.path);
  if (typeof audioUrl !== 'string' || !audioUrl) {
    throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  }

  let audioResponse;
  try {
    audioResponse = await upstreamFetch(audioUrl, { signal }, TTS_TIMEOUT_MS);
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new SpeechError('GATEWAY_TIMEOUT', 504);
    throw error;
  }
  debugLog('tts audio', audioResponse.status, audioResponse.headers.get('content-type'), audioResponse.headers.get('content-length'));
  if (!audioResponse.ok) throw httpError(audioResponse.status);
  const declared = Number(audioResponse.headers.get('content-length') ?? '0');
  if (declared > MAX_AUDIO_BYTES) throw new SpeechError('AUDIO_TOO_LARGE', 502);
  let audio;
  try {
    audio = Buffer.from(await audioResponse.arrayBuffer());
  } catch (error) {
    if (error?.name === 'TimeoutError') throw new SpeechError('GATEWAY_TIMEOUT', 504);
    throw error;
  }
  if (audio.length > MAX_AUDIO_BYTES) throw new SpeechError('AUDIO_TOO_LARGE', 502);
  if (audio.length < 44 || audio.toString('ascii', 0, 4) !== 'RIFF' || audio.toString('ascii', 8, 12) !== 'WAVE') {
    throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
  }
  return audio;
}

export function apply(ctx) {
  let presetCache = null;
  let resolvingPreset = null;

  async function resolvePreset() {
    if (presetCache && presetCache.expiresAt > Date.now()) return presetCache;
    if (resolvingPreset) return resolvingPreset;
    resolvingPreset = (async () => {
      debugLog('resolve preset start');
      const hash = `dshnagato${randomUUID().replaceAll('-', '')}`;
      await joinQueue([CHARACTER], 2, hash, PRESET_TIMEOUT_MS);
      const selected = await joinQueue([CHARACTER, PRESET], 3, hash, PRESET_TIMEOUT_MS);
      debugLog('resolve preset selected');
      const file = selected?.data?.[0]?.value;
      const prompt = selected?.data?.[1]?.value;
      debugLog('selected preset', selected?.data?.map((item) => item?.value && typeof item.value === 'object' ? item.value.url : item?.value));
      if (typeof file?.url !== 'string' || !file.url || typeof prompt !== 'string' || !prompt) {
        throw new SpeechError('UPSTREAM_UNAVAILABLE', 502);
      }
      const resolved = { refFile: file, prompt, expiresAt: Date.now() + PRESET_TTL_MS };
      presetCache = resolved;
      return resolved;
    })().finally(() => {
      resolvingPreset = null;
    });
    return resolvingPreset;
  }

  async function synthesize(text, signal) {
    const preset = await resolvePreset();
    debugLog('synthesizing characters', text.length);
    try {
      return await callTts(text, preset, signal);
    } catch (error) {
      // A preset URL can expire while idle. Refresh once for upstream failures,
      // not for a caller cancellation or an explicit rate limit.
      if (error instanceof SpeechError && error.code === 'UPSTREAM_UNAVAILABLE') {
        debugLog('synthesis failed; refreshing the character preset', error.message);
        if (presetCache === preset) presetCache = null;
        const refreshed = await resolvePreset();
        return callTts(text, refreshed, signal);
      }
      throw error;
    }
  }

  async function handleNodeRequest(req, res) {
    debugLog('incoming', req.method, req.url);
    if (req.method !== 'POST') {
      sendJson(res, 405, 'METHOD_NOT_ALLOWED', { Allow: 'POST' });
      return;
    }
    const abort = new AbortController();
    const onAborted = () => abort.abort();
    const onClose = () => {
      if (!res.writableEnded) abort.abort();
    };
    req.once('aborted', onAborted);
    res.once('close', onClose);
    try {
      const payload = await readJsonBody(req);
      const text = typeof payload?.text === 'string' ? payload.text.trim() : '';
      debugLog('request body parsed', text.length);
      if (!text) throw new SpeechError('TEXT_EMPTY', 400);
      if (text.length > MAX_TEXT_LENGTH) throw new SpeechError('TEXT_TOO_LONG', 413);
      const audio = await synthesize(text, abort.signal);
      if (res.destroyed || res.writableEnded) return;
      res.writeHead(200, {
        'Content-Type': 'audio/wav',
        'Content-Length': String(audio.length),
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(audio);
    } catch (error) {
      if (abort.signal.aborted || error?.name === 'AbortError') {
        if (res.destroyed || res.writableEnded) return;
        res.writeHead(499);
        res.end();
        return;
      }
      debugLog('request failed', error?.message || error);
      if (error instanceof SpeechError) {
        sendJson(res, error.status, error.code);
      } else if (error?.name === 'TimeoutError') {
        sendJson(res, 504, 'GATEWAY_TIMEOUT');
      } else {
        sendJson(res, 502, 'UPSTREAM_UNAVAILABLE');
      }
    } finally {
      req.off('aborted', onAborted);
      res.off('close', onClose);
    }
  }

  ctx.effect(() => ctx.webServer.register({
    kind: 'exact',
    path: ROUTE,
    auth: 'required',
    handler: handleNodeRequest,
  }));
}
