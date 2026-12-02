exports.handler = async function (event) {
  if (event.httpMethod !== "POST") {
    return { statusCode: 405, body: "Method Not Allowed" };
  }

  // Only accept requests coming from Stellara's own pages. This stops other sites and
  // scripts from using the API key. It is a first guard, not full protection:
  // the Pro topic gate still lives in the browser (see app.js).
  const allowed = new Set([
    'https://stellara-horoscope.com',
    'https://www.stellara-horoscope.com',
    process.env.URL,
    process.env.DEPLOY_URL,
    process.env.DEPLOY_PRIME_URL,
  ].filter(Boolean));
  const origin = event.headers?.origin || event.headers?.Origin || '';
  if (!allowed.has(origin)) {
    return { statusCode: 403, body: JSON.stringify({ error: "Forbidden." }) };
  }

  const apiKey = process.env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    return { statusCode: 500, body: JSON.stringify({ error: "API key not configured." }) };
  }

  let body;
  try {
    body = JSON.parse(event.body);
  } catch {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid request body." }) };
  }

  // Accept one user message of reasonable size, and cap the output length.
  const msgs = body && body.messages;
  if (
    !Array.isArray(msgs) || msgs.length !== 1 ||
    msgs[0].role !== "user" || typeof msgs[0].content !== "string" ||
    msgs[0].content.length === 0 || msgs[0].content.length > 20000
  ) {
    return { statusCode: 400, body: JSON.stringify({ error: "Invalid request." }) };
  }
  const maxTokens = Math.min(Math.max(parseInt(body.maxTokens, 10) || 900, 1), 1500);

  try {
    const response = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
      },
      body: JSON.stringify({
        model: "claude-sonnet-4-6",
        max_tokens: maxTokens,
        messages: msgs,
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      console.error("[horoscope] Claude API error:", response.status, JSON.stringify(data));
      return {
        statusCode: 502,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ error: data?.error?.message || `Claude API returned ${response.status}` }),
      };
    }

    return {
      statusCode: 200,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(data),
    };
  } catch (err) {
    console.error("[horoscope] Unhandled error:", err);
    return {
      statusCode: 500,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ error: err.message }),
    };
  }
};
