
const express = require("express");
const crypto = require("crypto");

const app = express();

const PORT = process.env.PORT || 3000;
const AUTH_KEY = process.env.GIGACHAT_AUTH_KEY;
const SCOPE = process.env.GIGACHAT_SCOPE || "GIGACHAT_API_PERS";
const MODEL = process.env.GIGACHAT_MODEL || "GigaChat-2";

app.use(express.json({ limit: "100kb" }));

// Логирование запросов и CORS
app.use((req, res, next) => {
  const origin = req.headers.origin;

  console.log(
    "REQUEST:",
    req.method,
    req.path,
    origin || "no-origin"
  );

  const allowed = (process.env.ALLOWED_ORIGINS || "")
    .split(",")
    .map(x => x.trim())
    .filter(Boolean);

  if (origin && (!allowed.length || allowed.includes(origin))) {
    res.setHeader("Access-Control-Allow-Origin", origin);
    res.setHeader("Vary", "Origin");
  }

  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }

  next();
});

let accessToken = null;
let tokenExpiresAt = 0;

// Получение токена GigaChat
async function getAccessToken() {
  if (accessToken && Date.now() < tokenExpiresAt) {
    return accessToken;
  }

  if (!AUTH_KEY) {
    throw new Error("GIGACHAT_AUTH_KEY is not configured");
  }

  const response = await fetch(
    "https://ngw.devices.sberbank.ru:9443/api/v2/oauth",
    {
      method: "POST",
      headers: {
        Authorization: `Basic ${AUTH_KEY}`,
        RqUID: crypto.randomUUID(),
        "Content-Type": "application/x-www-form-urlencoded"
      },
      body: new URLSearchParams({ scope: SCOPE })
    }
  );

  if (!response.ok) {
    console.error("GigaChat OAuth error:", response.status);
    throw new Error(`GigaChat authorization failed: ${response.status}`);
  }

  const data = await response.json();

  accessToken = data.access_token;
  tokenExpiresAt = Date.now() + 25 * 60 * 1000;

  console.log("GigaChat authorization successful");

  return accessToken;
}

// Проверка доступности сервера
app.get("/", (req, res) => {
  res.json({
    status: "ok",
    service: "GigaChat API"
  });
});

// Чат с GigaChat
app.post("/api/chat", async (req, res) => {
  try {
    const message = String(req.body.message || "").trim();

    if (!message) {
      return res.status(400).json({
        error: "Message is required"
      });
    }

    console.log("CHAT MESSAGE RECEIVED");

    const history = Array.isArray(req.body.history)
      ? req.body.history
          .filter(item =>
            ["user", "assistant"].includes(item.role) &&
            typeof item.content === "string"
          )
          .slice(-10)
          .map(item => ({
            role: item.role,
            content: item.content.slice(0, 4000)
          }))
      : [];

    if (
      !history.length ||
      history[history.length - 1].role !== "user" ||
      history[history.length - 1].content !== message
    ) {
      history.push({
        role: "user",
        content: message
      });
    }

    const token = await getAccessToken();

    const response = await fetch(
      "https://api.giga.chat/v1/chat/completions",
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          model: MODEL,
          messages: history,
          stream: false,
          max_tokens: 500
        })
      }
    );

    if (!response.ok) {
      console.error("GigaChat API error:", response.status);
      return res.status(502).json({
        error: "GigaChat request failed"
      });
    }

    const data = await response.json();
    const answer = data.choices?.[0]?.message?.content;

    if (!answer) {
      console.error("Empty GigaChat response");

      return res.status(502).json({
        error: "Empty GigaChat response"
      });
    }

    console.log("GigaChat response successful");

    return res.json({ answer });

  } catch (error) {
    console.error("Chat error:", error.message);

    return res.status(500).json({
      error: "Internal server error"
    });
  }
});

// Запуск сервера
app.listen(PORT, "0.0.0.0", () => {
  console.log(`GigaChat API listening on port ${PORT}`);
});
