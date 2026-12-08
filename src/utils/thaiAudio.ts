import { autocorrectThaiTypingOrder } from './thaiTones';

export const AUDIO_ENABLED_KEY = 'thai_hasis_audio_enabled';

export function isThaiAudioEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return localStorage.getItem(AUDIO_ENABLED_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setThaiAudioEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(AUDIO_ENABLED_KEY, String(enabled));
  } catch {}
  if (!enabled) {
    stopThaiSpeech();
  }
  try {
    window.dispatchEvent(new CustomEvent('thai-hasis-audio-changed', { detail: enabled }));
  } catch {}
}

export interface ThaiAudioStatus {
  ok: boolean;
  reason?: 'unsupported' | 'no_thai_voice' | 'playback_failed' | 'muted' | 'autoplay_blocked';
  voicesCount?: number;
  thaiVoicesCount?: number;
  errorCode?: string;
}

function emitAudioStatus(status: ThaiAudioStatus): void {
  if (typeof window === 'undefined') return;
  try {
    window.dispatchEvent(new CustomEvent<ThaiAudioStatus>('thai-hasis-audio-status', { detail: status }));
  } catch {}
}

let sharedAudioEl: HTMLAudioElement | null = null;
let activePlaybackToken = 0;

let cachedThaiVoice: SpeechSynthesisVoice | null = null;
let activeUtterance: SpeechSynthesisUtterance | null = null;
let startWatchdogTimer: number | null = null;
let keepAliveTimer: number | null = null;
const failedVoiceURIs = new Set<string>();

function getSharedAudioElement(): HTMLAudioElement | null {
  if (typeof window === 'undefined' || typeof Audio === 'undefined') return null;
  if (!sharedAudioEl) {
    sharedAudioEl = new Audio();
    sharedAudioEl.preload = 'auto';
  }
  return sharedAudioEl;
}

function clearPlaybackTimers(): void {
  if (typeof window === 'undefined') return;
  if (startWatchdogTimer !== null) {
    window.clearTimeout(startWatchdogTimer);
    startWatchdogTimer = null;
  }
  if (keepAliveTimer !== null) {
    window.clearInterval(keepAliveTimer);
    keepAliveTimer = null;
  }
}

function getThaiVoices(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice[] {
  if (!voices || voices.length === 0) return [];
  return voices.filter((v) => {
    const lang = (v.lang || '').toLowerCase().replace('_', '-');
    return lang === 'th' || lang.startsWith('th-');
  });
}

function findBestThaiVoice(voices: SpeechSynthesisVoice[]): SpeechSynthesisVoice | null {
  const thaiVoices = getThaiVoices(voices).filter((v) => !failedVoiceURIs.has(v.voiceURI));
  if (thaiVoices.length === 0) return null;

  const localNonSiri = thaiVoices.filter((v) => v.localService && !/siri/i.test(v.name));
  if (localNonSiri.length > 0) {
    return (
      localNonSiri.find((v) => /kanya|narisa|premwadee|niwat/i.test(v.name)) ||
      localNonSiri.find((v) => /enhanced|premium|natural/i.test(v.name)) ||
      localNonSiri[0]
    );
  }

  return (
    thaiVoices.find((v) => v.localService) ||
    thaiVoices.find((v) => /kanya|narisa|premwadee|niwat/i.test(v.name) && !/siri/i.test(v.name)) ||
    thaiVoices.find((v) => /google|microsoft/i.test(v.name)) ||
    thaiVoices.find((v) => !/siri/i.test(v.name)) ||
    thaiVoices[0]
  );
}

if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
  const updateVoice = () => {
    try {
      const voices = window.speechSynthesis.getVoices();
      cachedThaiVoice = findBestThaiVoice(voices);
    } catch {}
  };
  updateVoice();
  try {
    if (typeof window.speechSynthesis.addEventListener === 'function') {
      window.speechSynthesis.addEventListener('voiceschanged', updateVoice);
    } else if (window.speechSynthesis.onvoiceschanged !== undefined) {
      window.speechSynthesis.onvoiceschanged = updateVoice;
    }
  } catch {}
}

// Direct phonetic mappings for standalone vowel symbols, consonants, and tone/special signs
const SPECIAL_AUDIO_MAP: Record<string, string> = {
  '-ะ': 'สะระ อะ',
  '◌ะ': 'สะระ อะ',
  'ะ': 'สะระ อะ',
  '-า': 'สะระ อา',
  '◌า': 'สะระ อา',
  'า': 'สะระ อา',
  '-ิ': 'สะระ อิ',
  '◌ิ': 'สะระ อิ',
  'ิ': 'สะระ อิ',
  '-ี': 'สะระ อี',
  '◌ี': 'สะระ อี',
  'ี': 'สะระ อี',
  '-ึ': 'สะระ อึ',
  '◌ึ': 'สะระ อึ',
  'ึ': 'สะระ อึ',
  '-ื': 'สะระ อือ',
  '◌ื': 'สะระ อือ',
  'ื': 'สะระ อือ',
  'ือ': 'สะระ อือ',
  '-ุ': 'สะระ อุ',
  '◌ุ': 'สะระ อุ',
  'ุ': 'สะระ อุ',
  '-ู': 'สะระ อู',
  '◌ู': 'สะระ อู',
  'ู': 'สะระ อู',
  'เ-ะ': 'สะระ เอะ',
  'เะ': 'สะระ เอะ',
  'เ-': 'สะระ เอ',
  'เ': 'สะระ เอ',
  'แ-ะ': 'สะระ แอะ',
  'แะ': 'สะระ แอะ',
  'แ-': 'สะระ แอ',
  'แ': 'สะระ แอ',
  'โ-ะ': 'สะระ โอะ',
  'โะ': 'สะระ โอะ',
  'โ-': 'สะระ โอ',
  'โ': 'สะระ โอ',
  'เ-าะ': 'สะระ เอาะ',
  'เาะ': 'สะระ เอาะ',
  '-อ': 'สะระ ออ',
  'เ-อะ': 'สะระ เออะ',
  'เอะ': 'สะระ เออะ',
  'เ-อ': 'สะระ เออ',
  'เอ': 'สะระ เออ',
  'เ-ียะ': 'สะระ เอียะ',
  'เียะ': 'สะระ เอียะ',
  'เ-ีย': 'สะระ เอีย',
  'เีย': 'สะระ เอีย',
  'เ-ือะ': 'สะระ เอือะ',
  'เือะ': 'สะระ เอือะ',
  'เ-ือ': 'สะระ เอือ',
  'เือ': 'สะระ เอือ',
  '◌ัวะ': 'สะระ อัวะ',
  '-ัวะ': 'สะระ อัวะ',
  'ัวะ': 'สะระ อัวะ',
  '◌ัว': 'สะระ อัว',
  '-ัว': 'สะระ อัว',
  'ัว': 'สะระ อัว',
  '-ำ': 'สะระ อำ',
  '◌ำ': 'สะระ อำ',
  'ำ': 'สะระ อำ',
  'ใ-': 'สะระ ไอ ไม้ม้วน',
  'ใ': 'สะระ ไอ ไม้ม้วน',
  'ไ-': 'สะระ ไอ ไม้มลาย',
  'ไ': 'สะระ ไอ ไม้มลาย',
  'เ-า': 'สะระ เอา',
  'เา': 'สะระ เอา',
  // Consonants 1-44
  'ก': 'ก ไก่',
  'ข': 'ข ไข่',
  'ฃ': 'ฃ ขวด',
  'ค': 'ค ควาย',
  'ฅ': 'ฅ คน',
  'ฆ': 'ฆ ระฆัง',
  'ง': 'ง งู',
  'จ': 'จ จาน',
  'ฉ': 'ฉ ฉิ่ง',
  'ช': 'ช ช้าง',
  'ซ': 'ซ โซ่',
  'ฌ': 'ฌ เฌอ',
  'ญ': 'ญ ผู้หญิง',
  'ฎ': 'ฎ ชฎา',
  'ฏ': 'ฏ ปฏัก',
  'ฐ': 'ฐ ฐาน',
  'ฑ': 'ฑ มณโฑ',
  'ฒ': 'ฒ ผู้เฒ่า',
  'ณ': 'ณ เณร',
  'ด': 'ด เด็ก',
  'ต': 'ต เต่า',
  'ถ': 'ถ ถุง',
  'ท': 'ท ทหาร',
  'ธ': 'ธ ธง',
  'น': 'น หนู',
  'บ': 'บ ใบไม้',
  'ป': 'ป ปลา',
  'ผ': 'ผ ผึ้ง',
  'ฝ': 'ฝ ฝา',
  'พ': 'พ พาน',
  'ฟ': 'ฟ ฟัน',
  'ภ': 'ภ สำเภา',
  'ม': 'ม ม้า',
  'ย': 'ย ยักษ์',
  'ร': 'ร เรือ',
  'ล': 'ล ลิง',
  'ว': 'ว แหวน',
  'ศ': 'ศ ศาลา',
  'ษ': 'ษ ฤๅษี',
  'ส': 'ส เสือ',
  'ห': 'ห หีบ',
  'ฬ': 'ฬ จุฬา',
  'อ': 'อ อ่าง',
  'ฮ': 'ฮ นกฮูก',

  // Tone marks
  '่': 'ไม้เอก',
  '-่': 'ไม้เอก',
  '◌่': 'ไม้เอก',
  '้': 'ไม้โท',
  '-้': 'ไม้โท',
  '◌้': 'ไม้โท',
  '๊': 'ไม้ตรี',
  '-๊': 'ไม้ตรี',
  '◌๊': 'ไม้ตรี',
  '๋': 'ไม้จัตวา',
  '-๋': 'ไม้จัตวา',
  '◌๋': 'ไม้จัตวา',

  // Special marks & vowels
  '์': 'ตัวการันต์',
  '-์': 'ตัวการันต์',
  '◌์': 'ตัวการันต์',
  'ๆ': 'ไม้ยมก',
  '็': 'ไม้ไต่คู้',
  '-็': 'ไม้ไต่คู้',
  '◌็': 'ไม้ไต่คู้',
  'ฯ': 'ไปยาลน้อย',
  'ฯลฯ': 'ไปยาลใหญ่',
  '-ั': 'ไม้หันอากาศ',
  '◌ั': 'ไม้หันอากาศ',
  'ั': 'ไม้หันอากาศ',
  'ฤ': 'ตัวรึ',
  'ฤๅ': 'ตัวรือ',
  'ฦ': 'ตัวลึ',
  'ฦๅ': 'ตัวลือ',
};

// Phonetic overrides only for offline Web Speech API fallback where OS TTS vocoders mispronounce loanwords
const WEB_SPEECH_PHONETIC_REPLACEMENTS: Array<[RegExp, string]> = [
  [/เชฟ/g, 'เช้บ'],
  [/(^|[\s,.\-—–/])ข้าว(?=$|[\s,.\-—–/])/g, '$1ค่าว'],
  [/กอล์ฟ/g, 'ก๊อบ'],
  [/ลิฟต์/g, 'ลิบ'],
  [/เซฟ/g, 'เซ้บ'],
  [/บอร์ด/g, 'บอด'],
  [/การ์ด/g, 'กาด'],
  [/เสิร์ฟ/g, 'เสิบ'],
  [/บุฟเฟ[ต์่ต์]+/g, 'บุบเฟ่'],
  [/คอนเสิร์ต/g, 'คอนเสิด'],
  [/คอมพิวเตอร์/g, 'คอมพิวเต้อ'],
  [/อินเทอร์เน็ต/g, 'อินเทอเน็ต'],
  [/ออฟฟิ[ศส]/g, 'อ๊อฟฟิด'],
  [/ไอศ[กค]รีม/g, 'ไอสะกรีม'],
  [/แซนด์วิช/g, 'แซนวิด'],
  [/แอปเปิ้ล/g, 'แอบเปิ้ล'],
  [/โพสต์/g, 'โพด'],
  [/เว็บไซต์/g, 'เว็บไซ'],
];

function prepareSpeechTexts(rawInput: string): { naturalText: string; webSpeechText: string } {
  const rawText = autocorrectThaiTypingOrder(rawInput || '').trim();
  if (!rawText) return { naturalText: '', webSpeechText: '' };

  let targetText = rawText;

  if (SPECIAL_AUDIO_MAP[rawText]) {
    targetText = SPECIAL_AUDIO_MAP[rawText];
  } else {
    const parenMatch = rawText.match(/^([^\(\[\{（【]+)[\(\[\{（【]([^\)\]\}）】]+)[\)\]\}）】]/);
    if (parenMatch) {
      const beforeParen = parenMatch[1].trim();
      const insideParen = parenMatch[2].trim();

      if (!/[ก-๙]/.test(insideParen)) {
        targetText = beforeParen;
      } else {
        const cleanBefore = beforeParen.replace(/[\s\-\u25CC\u25CB]/g, '');
        if (cleanBefore.length <= 3) {
          targetText = insideParen;
        } else {
          targetText = beforeParen;
        }
      }
    } else {
      const cleanSymbol = rawText.replace(/[\u25CC\u25CB\u25CF\s\-]/g, '');
      if (cleanSymbol && SPECIAL_AUDIO_MAP[cleanSymbol]) {
        targetText = SPECIAL_AUDIO_MAP[cleanSymbol];
      }
    }
  }

  const normalizeVowelWords = (s: string) =>
    s
      .replace(/^สระ/g, 'สะระ ')
      .replace(/\s*สระ([^\s])/g, ' สะระ $1')
      .replace(/\bสระ\b/g, 'สะระ')
      .replace(/สะระ\s*ใอม้วน/g, 'สะระ ไอ ไม้ม้วน')
      .replace(/สะระ\s*ไอไม้มลาย/g, 'สะระ ไอ ไม้มลาย')
      .replace(/\s*[\/;\n]\s*/g, ', ')
      .replace(/\s+/g, ' ')
      .trim();

  const naturalText = normalizeVowelWords(targetText);

  let webTarget = targetText;
  for (const [pattern, replacement] of WEB_SPEECH_PHONETIC_REPLACEMENTS) {
    webTarget = webTarget.replace(pattern, replacement);
  }
  const webSpeechText = normalizeVowelWords(webTarget);

  return { naturalText, webSpeechText };
}

function speakWithWebSpeech(
  speechText: string,
  rate: number,
  finishOnce: () => void,
  token: number
): boolean {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    emitAudioStatus({ ok: false, reason: 'unsupported' });
    finishOnce();
    return false;
  }

  try {
    const synth = window.speechSynthesis;
    clearPlaybackTimers();

    const allVoices = synth.getVoices();
    const thaiVoices = getThaiVoices(allVoices);
    if (!cachedThaiVoice || failedVoiceURIs.has(cachedThaiVoice.voiceURI)) {
      cachedThaiVoice = findBestThaiVoice(allVoices);
    }

    const speakWithVoice = (voiceToUse: SpeechSynthesisVoice | null, allowFallbackRetry: boolean) => {
      if (token !== activePlaybackToken) return;

      const utt = new SpeechSynthesisUtterance(speechText);
      utt.lang = 'th-TH';
      utt.rate = rate;
      utt.pitch = 1.0;

      if (voiceToUse) {
        utt.voice = voiceToUse;
      }

      let hasStarted = false;

      utt.onstart = () => {
        if (activeUtterance !== utt || token !== activePlaybackToken) return;
        hasStarted = true;
        if (startWatchdogTimer !== null) {
          window.clearTimeout(startWatchdogTimer);
          startWatchdogTimer = null;
        }
        emitAudioStatus({
          ok: true,
          voicesCount: allVoices.length,
          thaiVoicesCount: thaiVoices.length,
        });

        if (keepAliveTimer !== null) {
          window.clearInterval(keepAliveTimer);
        }
        keepAliveTimer = window.setInterval(() => {
          try {
            if (synth.speaking && synth.paused) {
              synth.resume();
            }
          } catch {}
        }, 5000);
      };

      utt.onend = () => {
        if (activeUtterance === utt) {
          activeUtterance = null;
        }
        finishOnce();
      };

      utt.onerror = (event) => {
        if (activeUtterance !== utt || token !== activePlaybackToken) return;
        activeUtterance = null;
        clearPlaybackTimers();

        const errType = (event as SpeechSynthesisErrorEvent | undefined)?.error || 'unknown';
        if (errType === 'canceled' || errType === 'interrupted') {
          finishOnce();
          return;
        }

        if (voiceToUse) {
          failedVoiceURIs.add(voiceToUse.voiceURI);
          cachedThaiVoice = null;
        }

        if (allowFallbackRetry && voiceToUse) {
          const nextVoice = findBestThaiVoice(synth.getVoices());
          speakWithVoice(nextVoice !== voiceToUse ? nextVoice : null, false);
          return;
        }

        const freshVoices = synth.getVoices();
        const freshThaiCount = getThaiVoices(freshVoices).length;
        emitAudioStatus({
          ok: false,
          reason: freshThaiCount === 0 ? 'no_thai_voice' : 'playback_failed',
          voicesCount: freshVoices.length,
          thaiVoicesCount: freshThaiCount,
          errorCode: errType,
        });
        finishOnce();
      };

      activeUtterance = utt;

      if (synth.speaking || synth.pending) {
        try {
          synth.cancel();
        } catch {}
      }
      if (synth.paused) {
        try {
          synth.resume();
        } catch {}
      }

      synth.speak(utt);

      if (synth.paused) {
        try {
          synth.resume();
        } catch {}
      }

      startWatchdogTimer = window.setTimeout(() => {
        startWatchdogTimer = null;
        if (activeUtterance !== utt || hasStarted || token !== activePlaybackToken) return;

        if (voiceToUse) {
          failedVoiceURIs.add(voiceToUse.voiceURI);
          cachedThaiVoice = null;
        }

        try {
          synth.cancel();
        } catch {}

        if (allowFallbackRetry && voiceToUse) {
          const nextVoice = findBestThaiVoice(synth.getVoices());
          speakWithVoice(nextVoice !== voiceToUse ? nextVoice : null, false);
          return;
        }

        const freshVoices = synth.getVoices();
        const freshThaiCount = getThaiVoices(freshVoices).length;
        emitAudioStatus({
          ok: false,
          reason: freshThaiCount === 0 ? 'no_thai_voice' : 'playback_failed',
          voicesCount: freshVoices.length,
          thaiVoicesCount: freshThaiCount,
          errorCode: 'start_timeout',
        });
        activeUtterance = null;
        finishOnce();
      }, 900);
    };

    speakWithVoice(cachedThaiVoice, Boolean(cachedThaiVoice));
    return true;
  } catch {
    emitAudioStatus({ ok: false, reason: 'playback_failed' });
    finishOnce();
    return false;
  }
}

/**
 * Plays Thai pronunciation cleanly across all mobile & desktop browsers.
 * Uses server-backed /api/tts audio/mpeg via HTML5 <audio> synchronously inside the tap gesture,
 * with automatic fallback to browser Web Speech API when offline.
 */
export function speakThai(
  text: string,
  onEndOrRate?: (() => void) | number,
  rateParam: number = 0.95,
  options?: { force?: boolean }
): boolean {
  if (!options?.force && !isThaiAudioEnabled()) {
    stopThaiSpeech();
    if (typeof onEndOrRate === 'function') {
      try {
        onEndOrRate();
      } catch {}
    }
    return false;
  }

  if (typeof window === 'undefined') {
    if (typeof onEndOrRate === 'function') {
      try {
        onEndOrRate();
      } catch {}
    }
    return false;
  }

  const { naturalText, webSpeechText } = prepareSpeechTexts(text);
  if (!naturalText) {
    if (typeof onEndOrRate === 'function') {
      try {
        onEndOrRate();
      } catch {}
    }
    return false;
  }

  let rate = 0.95;
  if (typeof onEndOrRate === 'number') {
    rate = onEndOrRate;
  } else if (typeof rateParam === 'number') {
    rate = rateParam;
  }
  const clampedRate = Math.max(0.75, Math.min(1.4, rate));

  // Cancel any previous playback immediately and issue a fresh token
  stopThaiSpeech();
  const token = ++activePlaybackToken;

  const onEndCallback = typeof onEndOrRate === 'function' ? onEndOrRate : undefined;
  let finished = false;
  const finishOnce = () => {
    if (finished) return;
    finished = true;
    clearPlaybackTimers();
    if (onEndCallback) {
      try {
        onEndCallback();
      } catch {}
    }
  };

  const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
  const audio = getSharedAudioElement();

  if (isOnline && audio) {
    try {
      const ttsUrl = `/api/tts?text=${encodeURIComponent(naturalText)}`;

      audio.onplaying = () => {
        if (token !== activePlaybackToken) return;
        try {
          audio.playbackRate = clampedRate;
        } catch {}
        emitAudioStatus({ ok: true });
      };

      audio.onended = () => {
        if (token !== activePlaybackToken) return;
        finishOnce();
      };

      audio.onerror = () => {
        if (token !== activePlaybackToken) return;
        speakWithWebSpeech(webSpeechText, rate, finishOnce, token);
      };

      audio.src = ttsUrl;
      try {
        audio.playbackRate = clampedRate;
      } catch {}

      const playPromise = audio.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch((err: any) => {
          if (token !== activePlaybackToken) return;
          if (err?.name === 'AbortError') return;

          if (err?.name === 'NotAllowedError') {
            emitAudioStatus({ ok: false, reason: 'autoplay_blocked', errorCode: 'NotAllowedError' });
            finishOnce();
            return;
          }

          speakWithWebSpeech(webSpeechText, rate, finishOnce, token);
        });
      }

      return true;
    } catch {
      return speakWithWebSpeech(webSpeechText, rate, finishOnce, token);
    }
  }

  return speakWithWebSpeech(webSpeechText, rate, finishOnce, token);
}

/**
 * Stops any ongoing Thai audio or speech synthesis
 */
export function stopThaiSpeech(): void {
  activePlaybackToken++;
  clearPlaybackTimers();
  activeUtterance = null;

  if (sharedAudioEl) {
    try {
      sharedAudioEl.onplaying = null;
      sharedAudioEl.onended = null;
      sharedAudioEl.onerror = null;
      sharedAudioEl.pause();
      sharedAudioEl.currentTime = 0;
    } catch {}
  }

  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}
