import { GoogleGenAI } from '@google/genai';

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav', 'audio/x-wav', 'audio/wave', 'audio/webm', 'audio/mp4', 'audio/ogg', 'audio/mpeg'
]);
const MODEL = 'gemini-3.5-transcribe';

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}

function apiKey() {
  return (process.env.GEMINI_API_KEY || '').trim();
}

function sanitizeHintList(list, maxItems, maxLen) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length && out.length < maxItems; i++) {
    const v = String(list[i] || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
    if (v && !out.includes(v)) out.push(v);
  }
  return out;
}

async function transcribe(req) {
  const key = apiKey();
  if (!key) {
    return json({ error: 'MISSING_API_KEY', message: 'سرویس تشخیص صوتی هوشمند پیکربندی نشده است.' }, 503);
  }

  let body = {};
  try { body = (await req.json()) || {}; } catch { body = {}; }

  const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase().split(';')[0] : 'audio/wav';

  if (!rawAudio || rawAudio.length > 7500000 || !/^[A-Za-z0-9+/=]+$/.test(rawAudio)) {
    return json({ error: 'INVALID_AUDIO', message: 'فایل صوتی نامعتبر است یا حجم آن بیش از حد مجاز است.' }, 400);
  }
  if (!ALLOWED_AUDIO_MIMES.has(mimeType)) {
    return json({ error: 'UNSUPPORTED_MIME', message: 'فرمت صوتی پشتیبانی نمی‌شود.' }, 400);
  }

  const hints = body.hints && typeof body.hints === 'object' ? body.hints : {};
  const parties = sanitizeHintList(hints.parties, 45, 48);
  const cards = sanitizeHintList(hints.cards, 15, 40);
  const expect = typeof hints.expect === 'string' ? hints.expect.slice(0, 24) : '';

  const contextLines = [
    'این فایل صوتی یک دستور یا جملهٔ کوتاه حسابداری به زبان فارسی (محاوره یا رسمی ایرانی) در برنامهٔ «دفتر حساب» است.',
    'گفتار را دقیقاً به فارسی روان و بدون توضیحات اضافه، بدون علامت نقل‌قول و بدون متن انگلیسی رونویسی کن.',
    'اگر عدد یا مبلغ گفته شده (مثل پانصد هزار تومان، دو میلیون و دویست، صدوپنجاه تومن)، دقیقاً همان عبارت فارسی و عدد گفته‌شده را بنویس.',
    'اگر صدا فقط سکوت یا نویز بی‌معنی است، رشتهٔ خالی برگردان.'
  ];
  if (expect) contextLines.push('نوع پاسخ مورد انتظار در این مرحله: ' + expect);
  if (parties.length) contextLines.push('نام‌های احتمالی طرف حساب‌ها: ' + parties.join('، '));
  if (cards.length) contextLines.push('نام‌های احتمالی کارت‌ها و حساب‌ها: ' + cards.join('، '));

  try {
    const ai = new GoogleGenAI({ apiKey: key });
    const response = await ai.models.generateContent({
      model: MODEL,
      contents: { parts: [{ inlineData: { mimeType, data: rawAudio } }, { text: contextLines.join('\n') }] }
    });
    const text = String(response && response.text ? response.text : '')
      .replace(/^["'«]+|["'»]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return json({ text, model: MODEL });
  } catch (err) {
    const status = Number(err && (err.status || err.code)) || 502;
    const safeStatus = status >= 400 && status < 600 ? status : 502;
    return json({ error: 'TRANSCRIBE_FAILED', message: String(err && err.message ? err.message : 'خطا در سرویس تشخیص گفتار') }, safeStatus);
  }
}

export default async (req) => {
  const { pathname } = new URL(req.url);
  if (pathname === '/api/voice/health' && req.method === 'GET') {
    return json({ available: !!apiKey() });
  }
  if (pathname === '/api/voice/transcribe' && req.method === 'POST') {
    return transcribe(req);
  }
  return json({ error: 'NOT_FOUND' }, 404);
};

export const config = {
  path: ['/api/voice/health', '/api/voice/transcribe']
};
