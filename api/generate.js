function resolveGeminiApi(body) {
  const { apiType, target } = body || {};
  const normalized = String(apiType || target || '')
    .trim()
    .toLowerCase()
    .replace(/[\s_-]+/g, '');

  const isImage =
    normalized === 'apiimage' ||
    normalized === 'image' ||
    normalized === 'komik' ||
    normalized === 'komikdakwah' ||
    normalized === 'infografis';

  if (isImage) {
    return {
      id: 'API Image',
      envKey: 'GEMINI_API_KEY_IMAGE',
      apiKey: (process.env.GEMINI_API_KEY_IMAGE || process.env.GEMINI_API_KEY || '').trim()
    };
  }

  return {
    id: 'API Teks',
    envKey: 'GEMINI_API_KEY_TEKS',
    apiKey: (process.env.GEMINI_API_KEY_TEKS || process.env.GEMINI_API_KEY || '').trim()
  };
}

function normalizeModelName(rawModel) {
  const cleaned = String(rawModel || '')
    .trim()
    .replace(/^models\//i, '');
  if (!cleaned || cleaned === 'gemini-2.5-flash' || cleaned === 'gemini-2.5-flash-lite') {
    return 'gemini-3.8-flash';
  }
  return cleaned;
}

function extractInteractionText(interJson) {
  if (!interJson) return '';
  if (typeof interJson.output_text === 'string' && interJson.output_text.trim()) {
    return interJson.output_text.trim();
  }
  const outputs = Array.isArray(interJson.outputs)
    ? interJson.outputs
    : Array.isArray(interJson.output)
      ? interJson.output
      : [];
  const texts = [];
  for (const item of outputs) {
    if (!item) continue;
    if (typeof item.text === 'string') texts.push(item.text);
    if (Array.isArray(item.content)) {
      for (const c of item.content) {
        if (c && typeof c.text === 'string') texts.push(c.text);
      }
    }
  }
  return texts.join('\n').trim();
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const { action, model, prompt, imagePrompt } = body;
  const api = resolveGeminiApi(body);

  if (!api.apiKey) {
    return res.status(500).json({
      apiName: api.id,
      apiEnvKey: api.envKey,
      error: `${api.envKey} belum diatur di Environment Variables Vercel untuk ${api.id}.`
    });
  }

  try {
    // 1) Generate gambar untuk Komik Dakwah & Infografis via API Image
    if (action === 'visual_image' || action === 'infographic_image' || action === 'comic_image') {
      const imgPrompt =
        imagePrompt ||
        'Friendly modern flat cartoon vector scene for an Islamic dakwah comic and infographic, warm emerald green and amber gold tones, NO text, NO letters.';

      const imagenUrl =
        'https://generativelanguage.googleapis.com/v1beta/models/imagen-3.0-generate-002:predict?key=' +
        encodeURIComponent(api.apiKey);

      const imgRes = await fetch(imagenUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          instances: [{ prompt: imgPrompt }],
          parameters: {
            sampleCount: 1,
            aspectRatio: '16:9'
          }
        })
      });

      const imgJson = await imgRes.json();
      if (!imgRes.ok) {
        const msg =
          (imgJson && imgJson.error && imgJson.error.message) ||
          (`${api.id} HTTP ` + imgRes.status);
        return res.status(imgRes.status).json({
          apiName: api.id,
          apiEnvKey: api.envKey,
          error: msg
        });
      }

      const b64 =
        imgJson &&
        imgJson.predictions &&
        imgJson.predictions[0] &&
        imgJson.predictions[0].bytesBase64Encoded;

      if (!b64) {
        return res.status(500).json({
          apiName: api.id,
          apiEnvKey: api.envKey,
          error: `Data gambar tidak ditemukan pada respons ${api.id}.`
        });
      }

      return res.status(200).json({
        apiName: api.id,
        apiEnvKey: api.envKey,
        imageDataUrl: 'data:image/png;base64,' + b64
      });
    }

    // 2) Generate JSON terstruktur via Interactions API (gemini-3.8-flash)
    const chosenModel = normalizeModelName(model);
    const interactionUrl =
      'https://generativelanguage.googleapis.com/v1beta/interactions?key=' +
      encodeURIComponent(api.apiKey);

    const interRes = await fetch(interactionUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: chosenModel,
        input:
          (prompt || '') +
          '\n\nKembalikan HANYA JSON objek murni tanpa blok markdown ```json.',
        generation_config: {
          temperature: 0.7,
          max_output_tokens: 8192
        }
      })
    });

    const interJson = await interRes.json();
    if (!interRes.ok) {
      const errDetail =
        (interJson && interJson.error && interJson.error.message) ||
        (`${api.id} HTTP ` + interRes.status);
      return res.status(interRes.status).json({
        apiName: api.id,
        apiEnvKey: api.envKey,
        error: errDetail
      });
    }

    const rawText = extractInteractionText(interJson);
    if (!rawText) {
      return res.status(500).json({
        apiName: api.id,
        apiEnvKey: api.envKey,
        error: `Respons teks dari ${api.id} kosong.`
      });
    }

    return res.status(200).json({
      apiName: api.id,
      apiEnvKey: api.envKey,
      usedModel: chosenModel,
      rawText: rawText,
      webSources: []
    });
  } catch (err) {
    return res.status(500).json({
      apiName: api.id,
      apiEnvKey: api.envKey,
      error: (err && err.message) || `Terjadi kesalahan pada ${api.id} (/api/generate).`
    });
  }
}
