'use strict';

const express = require('express');
const fs = require('fs');
const path = require('path');
const { GoogleGenAI } = require('@google/genai');

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const publicDir = path.join(__dirname, 'public');

const ALLOWED_AUDIO_MIMES = new Set([
  'audio/wav',
  'audio/x-wav',
  'audio/wave',
  'audio/webm',
  'audio/mp4',
  'audio/ogg',
  'audio/mpeg'
]);

function getGenAiClient() {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  if (!key) return null;
  return new GoogleGenAI({
    apiKey: key,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build'
      }
    }
  });
}

function sanitizeHintList(list, maxItems, maxLen) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (let i = 0; i < list.length && out.length < maxItems; i++) {
    const v = String(list[i] || '').replace(/[\r\n\t]+/g, ' ').trim().slice(0, maxLen);
    if (v && out.indexOf(v) === -1) out.push(v);
  }
  return out;
}

app.use('/api', express.json({ limit: '8mb' }));

app.get('/api/voice/health', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ available: !!(process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim()) });
});

app.post('/api/voice/transcribe', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const ai = getGenAiClient();
  if (!ai) {
    return res.status(503).json({
      error: 'MISSING_API_KEY',
      message: 'سرویس تشخیص صوتی هوشمند پیکربندی نشده است.'
    });
  }

  const body = req.body || {};
  const rawAudio = typeof body.audioBase64 === 'string' ? body.audioBase64.trim() : '';
  const mimeType = typeof body.mimeType === 'string' ? body.mimeType.trim().toLowerCase().split(';')[0] : 'audio/wav';

  if (!rawAudio || rawAudio.length > 7500000 || !/^[A-Za-z0-9+/=]+$/.test(rawAudio)) {
    return res.status(400).json({
      error: 'INVALID_AUDIO',
      message: 'فایل صوتی نامعتبر است یا حجم آن بیش از حد مجاز است.'
    });
  }
  if (!ALLOWED_AUDIO_MIMES.has(mimeType)) {
    return res.status(400).json({
      error: 'UNSUPPORTED_MIME',
      message: 'فرمت صوتی پشتیبانی نمی‌شود.'
    });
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
    const response = await ai.models.generateContent({
      model: 'gemini-3.5-transcribe',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: rawAudio
            }
          },
          {
            text: contextLines.join('\n')
          }
        ]
      }
    });
    const text = String(response && response.text ? response.text : '')
      .replace(/^["'«]+|["'»]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    return res.json({ text, model: 'gemini-3.5-transcribe' });
  } catch (err) {
    const status = Number(err && (err.status || err.code)) || 502;
    const msg = String(err && err.message ? err.message : 'خطا در سرویس تشخیص گفتار');
    const safeStatus = status >= 400 && status < 600 ? status : 502;
    return res.status(safeStatus).json({
      error: 'TRANSCRIBE_FAILED',
      message: msg
    });
  }
});

app.get('/voice/manifest.json', (req, res, next) => {
  const manifestPath = path.join(publicDir, 'voice', 'manifest.json');
  fs.readFile(manifestPath, 'utf8', (err, raw) => {
    if (err) return next();
    try {
      const man = JSON.parse(raw);
      const first = man && man.files && man.files[0] && man.files[0].parts && man.files[0].parts[0] && man.files[0].parts[0].u;
      const cleanRel = first && !/^https?:/.test(first) ? first.replace(/^\/+/, '') : '';
      const resolved = cleanRel ? path.resolve(path.join(publicDir, 'voice'), cleanRel) : '';
      const voiceRoot = path.resolve(path.join(publicDir, 'voice')) + path.sep;
      man.hasLocal = !!(resolved && resolved.startsWith(voiceRoot) && fs.existsSync(resolved));
      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store');
      res.send(JSON.stringify(man));
    } catch (e) {
      next();
    }
  });
});

app.get('/healthz', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true });
});

app.use(express.static(publicDir, {
  setHeaders(res, filePath) {
    const base = path.basename(filePath);
    if (filePath.endsWith('.webmanifest')) {
      res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    } else if (base === 'sw.js' || base === 'index.html') {
      res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    }
  }
}));

app.get('/', (req, res) => {
  res.setHeader('Cache-Control', 'no-cache, must-revalidate');
  res.sendFile(path.join(publicDir, 'index.html'));
});

app.listen(PORT, HOST, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
});
