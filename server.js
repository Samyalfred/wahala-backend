// server.js — Wahala AI backend (script → voice → video)
// Uses: OpenAI (script), ElevenLabs (voice), Cloudinary (file hosting), D-ID (talking video)
import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import multer from "multer";
import axios from "axios";
import fs from "fs";
import { v2 as cloudinary } from "cloudinary";

dotenv.config();
const app = express();
app.use(cors());
app.use(express.json());

const upload = multer({ dest: "uploads/" });
const PORT = process.env.PORT || 8080;

// Configure Cloudinary (we'll put keys in Render environment)
cloudinary.config({
  cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
  api_key:    process.env.CLOUDINARY_API_KEY,
  api_secret: process.env.CLOUDINARY_API_SECRET
});

// Helper: upload a local file path to Cloudinary (auto type: image/audio/video)
function uploadToCloudinary(localPath, resource_type = "auto") {
  return new Promise((resolve, reject) => {
    cloudinary.uploader.upload(
      localPath,
      { resource_type },
      (err, res) => (err ? reject(err) : resolve(res))
    );
  });
}

// 1) Generate short funny African script (Pidgin) — OpenAI
app.post("/api/generate-script", async (req, res) => {
  try {
    const { prompt } = req.body;
    const r = await axios.post(
      "https://api.openai.com/v1/chat/completions",
      {
        model: "gpt-4o",
        messages: [
          {
            role: "system",
            content:
              "You are a hilarious African skit writer. Write a short 8–12 line dialogue in Nigerian Pidgin. Keep it clean, punchy, meme-friendly. Return only the dialogue lines."
          },
          { role: "user", content: prompt }
        ],
        temperature: 0.9,
        max_tokens: 300
      },
      { headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}` } }
    );

    const script = r.data.choices?.[0]?.message?.content?.trim() || "";
    res.json({ script });
  } catch (e) {
    console.error("SCRIPT_FAILED:", e?.response?.data || e.message);
    res.status(500).json({ error: "SCRIPT_FAILED" });
  }
});

// 2) Upload user image → return a public URL (Cloudinary)
app.post("/api/upload-image", upload.single("image"), async (req, res) => {
  try {
    const local = req.file.path;
    const out = await uploadToCloudinary(local, "image");
    fs.unlinkSync(local); // cleanup local temp
    res.json({ imageUrl: out.secure_url });
  } catch (e) {
    console.error("IMAGE_UPLOAD_FAILED:", e);
    res.status(500).json({ error: "IMAGE_UPLOAD_FAILED" });
  }
});

// 3) Turn script into voice (MP3 URL) — ElevenLabs → upload to Cloudinary
app.post("/api/generate-voice", async (req, res) => {
  try {
    const { scriptText } = req.body;

    const voiceResp = await axios({
      method: "POST",
      url: `https://api.elevenlabs.io/v1/text-to-speech/${process.env.ELEVENLABS_VOICE_ID}`,
      headers: {
        "xi-api-key": process.env.ELEVENLABS_API_KEY,
        "Content-Type": "application/json"
      },
      data: {
        text: scriptText,
        model_id: "eleven_monolingual_v1",
        voice_settings: { stability: 0.45, similarity_boost: 0.8 }
      },
      responseType: "arraybuffer"
    });

    // Save MP3 to temp file then upload to Cloudinary (as 'video' handles audio nicely)
    const tmp = `uploads/voice_${Date.now()}.mp3`;
    fs.writeFileSync(tmp, Buffer.from(voiceResp.data));
    const up = await uploadToCloudinary(tmp, "video"); // audio ok under video
    fs.unlinkSync(tmp);

    res.json({ audioUrl: up.secure_url });
  } catch (e) {
    console.error("VOICE_FAILED:", e?.response?.data || e.message);
    res.status(500).json({ error: "VOICE_FAILED" });
  }
});

// 4) Start D-ID video from image + audio URLs (returns job id)
app.post("/api/generate-video", async (req, res) => {
  try {
    const { imageUrl, audioUrl } = req.body;

    const payload = {
      script: { type: "audio", audio_url: audioUrl },
      source_url: imageUrl
    };

    const r = await axios.post("https://api.d-id.com/talks", payload, {
      headers: {
        Authorization: `Basic ${process.env.DID_API_KEY}`,
        "Content-Type": "application/json"
      }
    });

    res.json({ videoId: r.data.id });
  } catch (e) {
    console.error("VIDEO_START_FAILED:", e?.response?.data || e.message);
    res.status(500).json({ error: "VIDEO_START_FAILED" });
  }
});

// 5) Poll D-ID for video status/result URL
app.get("/api/video-status/:id", async (req, res) => {
  try {
    const { id } = req.params;
    const r = await axios.get(`https://api.d-id.com/talks/${id}`, {
      headers: { Authorization: `Basic ${process.env.DID_API_KEY}` }
    });
    res.json({
      status: r.data.status,
      result_url: r.data.result_url || null
    });
  } catch (e) {
    console.error("VIDEO_STATUS_FAILED:", e?.response?.data || e.message);
    res.status(500).json({ error: "VIDEO_STATUS_FAILED" });
  }
});

app.get("/", (_req, res) => res.send("Wahala AI backend is live ✅"));
app.listen(PORT, () => console.log(`Wahala backend on ${PORT}`));
