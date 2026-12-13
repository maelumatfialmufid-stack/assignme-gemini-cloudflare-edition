const DEFAULT_MODEL = "gemini-3.8-flash";
const MAX_FILE_BYTES = 15 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
  "image/heic",
  "image/heif",
]);

function textResponse(message, status = 200) {
  return new Response(message, {
    status,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

function getMimeType(file) {
  if (ALLOWED_MIME_TYPES.has(file.type)) return file.type;

  const extension = file.name.toLowerCase().split(".").pop();
  const byExtension = {
    pdf: "application/pdf",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    png: "image/png",
    webp: "image/webp",
    heic: "image/heic",
    heif: "image/heif",
  };

  return byExtension[extension] || "";
}

function toBase64(bytes) {
  let binary = "";
  const chunkSize = 0x8000;

  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const chunk = bytes.subarray(offset, offset + chunkSize);
    binary += String.fromCharCode(...chunk);
  }

  return btoa(binary);
}

async function health(env) {
  const configured = Boolean(env.GEMINI_API_KEY);
  return Response.json(
    {
      status: configured ? "ready" : "needs_configuration",
      geminiKeyConfigured: configured,
      model: env.GEMINI_MODEL || DEFAULT_MODEL,
    },
    {
      status: configured ? 200 : 503,
      headers: { "Cache-Control": "no-store" },
    },
  );
}

async function processFile(request, env) {
  const apiKey = env.GEMINI_API_KEY;
  if (!apiKey) {
    return textResponse(
      "The Gemini API key is not configured for this Worker environment. Add GEMINI_API_KEY as a Secret under Production (and Preview separately if you test Preview), then deploy.",
      503,
    );
  }

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > MAX_FILE_BYTES + 512 * 1024) {
    return textResponse("The upload is larger than the allowed 15 MB. Please compress it and try again.", 413);
  }

  let form;
  try {
    form = await request.formData();
  } catch {
    return textResponse("Could not read the uploaded form. Please select the file again.", 400);
  }

  const file = form.get("file");
  const subject = String(form.get("subject") || "General").trim().slice(0, 120);

  if (!file || typeof file.arrayBuffer !== "function" || !file.name) {
    return textResponse("Please upload a PDF or image file.", 400);
  }
  if (!subject) return textResponse("Please enter the subject name.", 400);
  if (file.size <= 0) return textResponse("The selected file is empty.", 400);
  if (file.size > MAX_FILE_BYTES) {
    return textResponse("The file is larger than 15 MB. Please compress it and try again.", 413);
  }

  const mimeType = getMimeType(file);
  if (!ALLOWED_MIME_TYPES.has(mimeType)) {
    return textResponse("Unsupported file type. Upload a PDF, JPG, PNG, WEBP, or HEIC file.", 415);
  }

  const fileBytes = new Uint8Array(await file.arrayBuffer());
  const fileData = toBase64(fileBytes);
  const model = String(env.GEMINI_MODEL || DEFAULT_MODEL).trim();
  const prompt = `You are an accurate academic assignment-solving assistant.\nSubject: ${subject}\n\nRead the attached assignment carefully. Solve every question in its original order, showing the necessary calculations and explanations appropriate for the subject and level. Start each answer with Ans1-, Ans2-, Ans3-, and so on. Use plain text without Markdown headings, bold markers, or italics. Put separate steps on separate lines. If a question asks for a diagram, do not attempt to draw it; explain what should be drawn instead. If any part of the uploaded page is unreadable or missing, clearly say so rather than guessing. Do not invent question text, measurements, or given information.`;

  let upstreamResponse;
  try {
    upstreamResponse = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey,
        },
        body: JSON.stringify({
          contents: [
            {
              role: "user",
              parts: [
                { text: prompt },
                { inlineData: { mimeType, data: fileData } },
              ],
            },
          ],
          generationConfig: { maxOutputTokens: 8192 },
        }),
      },
    );
  } catch {
    return textResponse("Could not connect to Gemini. Check the Worker deployment and try again.", 502);
  }

  let result;
  try {
    result = await upstreamResponse.json();
  } catch {
    return textResponse("Gemini returned an unreadable response. Please try again.", 502);
  }

  if (!upstreamResponse.ok) {
    const providerMessage = result?.error?.message;
    if (upstreamResponse.status === 401 || upstreamResponse.status === 403) {
      return textResponse("Gemini rejected this API key. Check that it is valid and enabled for the Gemini API.", 502);
    }
    if (upstreamResponse.status === 429) {
      return textResponse("Gemini usage limit reached. Check your API quota or billing settings, then try again.", 429);
    }
    return textResponse(
      `Gemini request failed (${upstreamResponse.status}). ${providerMessage || "Please check your model and API settings."}`,
      502,
    );
  }

  const answer = (result?.candidates?.[0]?.content?.parts || [])
    .map((part) => part.text || "")
    .join("\n")
    .trim();

  if (!answer) {
    const reason = result?.promptFeedback?.blockReason;
    return textResponse(
      reason
        ? `Gemini could not process this file (reason: ${reason}). Try a different file.`
        : "Gemini did not return an answer. Please try again.",
      502,
    );
  }

  return textResponse(answer);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === "/api/health") {
      if (request.method !== "GET") return textResponse("Method not allowed. Use GET.", 405);
      return health(env);
    }

    if (url.pathname === "/api/process-file") {
      if (request.method !== "POST") return textResponse("Method not allowed. Use POST.", 405);
      return processFile(request, env);
    }

    if (url.pathname.startsWith("/api/")) {
      return textResponse("Not found.", 404);
    }

    return env.ASSETS.fetch(request);
  },
};
