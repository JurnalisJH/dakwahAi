function resolveOpenAiApi(body) {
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
      envKey: 'OPENAI_API_KEY_IMAGE',
      apiKey: (process.env.OPENAI_API_KEY_IMAGE || process.env.OPENAI_API_KEY || '').trim()
    };
  }

  return {
    id: 'API Teks',
    envKey: 'OPENAI_API_KEY_TEKS',
    apiKey: (process.env.OPENAI_API_KEY_TEKS || process.env.OPENAI_API_KEY || '').trim()
  };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const body = req.body || {};
  const { action, model, prompt, imagePrompt } = body;
  const api = resolveOpenAiApi(body);

  if (!api.apiKey) {
    return res.status(500).json({
      apiName: api.id,
      apiEnvKey: api.envKey,
      error: `${api.envKey} belum diatur di Environment Variables Vercel untuk ${api.id}.`
    });
  }

  try {
    // 1) Generate Gambar untuk Komik Dakwah & Infografis via OpenAI API Image
    if (action === 'visual_image' || action === 'infographic_image' || action === 'comic_image') {
      const imgPrompt =
        imagePrompt ||
        'Friendly modern flat cartoon vector scene for an Islamic dakwah comic and infographic, warm emerald green and amber gold tones, NO text, NO letters.';

      const imgRes = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': 'Bearer ' + api.apiKey
        },
        body: JSON.stringify({
          model: 'gpt-image-1',
          prompt: imgPrompt,
          size: '1536x1024'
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

      const firstItem = (imgJson && imgJson.data && imgJson.data[0]) || {};
      const imageDataUrl = firstItem.b64_json
        ? 'data:image/png;base64,' + firstItem.b64_json
        : (firstItem.url || '');

      if (!imageDataUrl) {
        return res.status(500).json({
          apiName: api.id,
          apiEnvKey: api.envKey,
          error: `Data gambar tidak ditemukan pada respons ${api.id}.`
        });
      }

      return res.status(200).json({
        apiName: api.id,
        apiEnvKey: api.envKey,
        imageDataUrl: imageDataUrl
      });
    }

    // 2) Generate JSON terstruktur untuk API Teks atau API Image via OpenAI Chat Completions
    const chosenModel =
      typeof model === 'string' && model.trim().length > 0
        ? model.trim()
        : 'gpt-4o-mini';

    const chatRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + api.apiKey
      },
      body: JSON.stringify({
        model: chosenModel,
        temperature: 0.7,
        max_tokens: 4096,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'user',
            content: prompt || ''
          }
        ]
      })
    });

    const chatJson = await chatRes.json();
    if (!chatRes.ok) {
      const errDetail =
        (chatJson && chatJson.error && chatJson.error.message) ||
        (`${api.id} HTTP ` + chatRes.status);
      return res.status(chatRes.status).json({
        apiName: api.id,
        apiEnvKey: api.envKey,
        error: errDetail
      });
    }

    const rawText =
      (chatJson &&
        chatJson.choices &&
        chatJson.choices[0] &&
        chatJson.choices[0].message &&
        typeof chatJson.choices[0].message.content === 'string'
        ? chatJson.choices[0].message.content
        : ''
      ).trim();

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
      usedModel: (chatJson && chatJson.model) || chosenModel,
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
