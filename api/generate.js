export default async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed. Gunakan POST.' });
  }

  try {
    var body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    var action = String(body.action || 'script').trim();
    var apiKey = String(body.apiKey || process.env.GEMINI_API_KEY || '').trim();

    if (!apiKey) {
      return res.status(400).json({
        error: 'Google Gemini API Key belum diisi. Silakan isi di Dashboard Admin atau set GEMINI_API_KEY.'
      });
    }

    if (action === 'comic_image' || action === 'infographic_image') {
      var imagePrompt = String(body.imagePrompt || '').trim();
      if (!imagePrompt) {
        return res.status(400).json({ error: 'imagePrompt kosong.' });
      }

      var imageModels = ['imagen-3.0-generate-002', 'gemini-2.5-flash-image'];
      var imageResult = await generateImageWithFallback(apiKey, imageModels, imagePrompt, action, 25000);
      return res.status(200).json({
        imageDataUrl: imageResult.imageDataUrl,
        usedModel: imageResult.usedModel
      });
    }

    var prompt = String(body.prompt || '').trim();
    if (!prompt) {
      return res.status(400).json({ error: 'Prompt naskah tidak boleh kosong.' });
    }

    var requestedModel = resolveScriptModel(body.model);
    var scriptResult = await generateScriptText(apiKey, requestedModel, prompt, 22000);

    return res.status(200).json({
      rawText: scriptResult.rawText,
      webSources: [],
      usedModel: scriptResult.usedModel
    });
  } catch (err) {
    var message = err && err.name === 'AbortError'
      ? 'Permintaan ke Gemini API melewati batas waktu (timeout). Coba lagi atau pilih model Flash/Lite.'
      : (err && err.message ? err.message : 'Terjadi kesalahan internal pada /api/generate.');

    return res.status(500).json({ error: message });
  }
}

function resolveScriptModel(rawModel) {
  var m = String(rawModel || '').trim();
  if (!m) return 'gemini-2.5-flash';
  return m;
}

async function fetchWithTimeout(url, options, timeoutMs) {
  var controller = new AbortController();
  var timer = setTimeout(function () {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function generateScriptText(apiKey, model, prompt, timeoutMs) {
  var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
    encodeURIComponent(model) +
    ':generateContent?key=' +
    encodeURIComponent(apiKey);

  var payload = {
    contents: [
      {
        role: 'user',
        parts: [{ text: prompt }]
      }
    ],
    generationConfig: {
      temperature: 0.4,
      maxOutputTokens: 3072,
      responseMimeType: 'application/json'
    }
  };

  var response = await fetchWithTimeout(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  }, timeoutMs);

  var rawText = await response.text();
  var parsed = null;
  try {
    parsed = rawText ? JSON.parse(rawText) : null;
  } catch (_) {
    parsed = null;
  }

  if (!response.ok) {
    var apiErr = parsed && parsed.error && parsed.error.message
      ? parsed.error.message
      : ('Gemini API error HTTP ' + response.status);
    throw new Error(apiErr);
  }

  var candidate = parsed && parsed.candidates && parsed.candidates[0];
  var parts = candidate && candidate.content && candidate.content.parts ? candidate.content.parts : [];
  var outputText = parts
    .filter(function (p) { return typeof p.text === 'string' && !p.thought; })
    .map(function (p) { return p.text; })
    .join('\n')
    .trim();

  if (!outputText) {
    outputText = parts
      .filter(function (p) { return typeof p.text === 'string'; })
      .map(function (p) { return p.text; })
      .join('\n')
      .trim();
  }

  if (!outputText) {
    throw new Error('Model tidak mengembalikan teks keluaran.');
  }

  return {
    rawText: outputText,
    usedModel: model
  };
}

async function generateImageWithFallback(apiKey, models, promptText, action, timeoutMs) {
  var aspectRatio = action === 'infographic_image' ? '4:3' : '16:9';
  var lastError = null;

  for (var i = 0; i < models.length; i++) {
    var modelName = models[i];
    try {
      if (modelName.indexOf('imagen-') === 0) {
        var imagenUrl = 'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(modelName) +
          ':predict?key=' +
          encodeURIComponent(apiKey);

        var imgRes = await fetchWithTimeout(imagenUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            instances: [{ prompt: promptText }],
            parameters: {
              sampleCount: 1,
              aspectRatio: aspectRatio
            }
          })
        }, timeoutMs);

        var imgJson = await imgRes.json();
        if (!imgRes.ok) {
          throw new Error((imgJson && imgJson.error && imgJson.error.message) || ('HTTP ' + imgRes.status));
        }

        var pred = imgJson && imgJson.predictions && imgJson.predictions[0];
        var b64 = pred && (pred.bytesBase64Encoded || pred.b64Json);
        var mime = (pred && pred.mimeType) || 'image/png';
        if (b64) {
          return {
            imageDataUrl: 'data:' + mime + ';base64,' + b64,
            usedModel: modelName
          };
        }
      } else {
        var gemUrl = 'https://generativelanguage.googleapis.com/v1beta/models/' +
          encodeURIComponent(modelName) +
          ':generateContent?key=' +
          encodeURIComponent(apiKey);

        var gemRes = await fetchWithTimeout(gemUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: promptText }] }],
            generationConfig: {
              responseModalities: ['IMAGE']
            }
          })
        }, timeoutMs);

        var gemJson = await gemRes.json();
        if (!gemRes.ok) {
          throw new Error((gemJson && gemJson.error && gemJson.error.message) || ('HTTP ' + gemRes.status));
        }

        var cand = gemJson && gemJson.candidates && gemJson.candidates[0];
        var gemParts = cand && cand.content && cand.content.parts ? cand.content.parts : [];
        for (var j = 0; j < gemParts.length; j++) {
          var inline = gemParts[j].inlineData || gemParts[j].inline_data;
          if (inline && inline.data) {
            var gemMime = inline.mimeType || inline.mime_type || 'image/png';
            return {
              imageDataUrl: 'data:' + gemMime + ';base64,' + inline.data,
              usedModel: modelName
            };
          }
        }
      }
    } catch (err) {
      lastError = err;
    }
  }

  throw new Error(lastError && lastError.message ? lastError.message : 'Gagal membuat gambar AI.');
}
