//! Optional AI assist for voice dictation.
//!
//! Speech recognition and the local dictation formatter run on-device. When
//! the writer plugs in an OpenCode Go API key, each finalized line is sent to
//! their configured OpenAI-compatible endpoint so the model can read the scene
//! context before placing action, dialogue, character cues and scene headings.
//! Audio never leaves the device.

use std::io::Read;
use std::time::Duration;

use base64::Engine as _;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::settings::{AppSettings, ImageAiSettings, VoiceAiSettings};

const MAX_RECENT_BLOCKS: usize = 6;
const MAX_BLOCK_CHARS: usize = 160;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentBlock {
    #[serde(rename = "type")]
    pub kind: String,
    pub text: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiContext {
    #[serde(default)]
    pub pending_cue: bool,
    #[serde(default)]
    pub recent_blocks: Vec<RecentBlock>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiReply {
    pub content: String,
    pub model: String,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImageReply {
    pub data_url: String,
    pub model: String,
    pub revised_prompt: Option<String>,
}

fn truncate_chars(text: &str, max: usize) -> String {
    let clean = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if clean.chars().count() <= max {
        clean
    } else {
        let mut out: String = clean.chars().take(max.saturating_sub(1)).collect();
        out.push('…');
        out
    }
}

pub fn validate_settings(settings: &VoiceAiSettings) -> Result<(), String> {
    let key = settings.api_key.trim();
    if key.is_empty() {
        return Err("Add your OpenCode Go API key in Settings first.".into());
    }
    let base = settings.base_url.trim();
    let allowed = base.starts_with("https://")
        || base.starts_with("http://localhost")
        || base.starts_with("http://127.0.0.1");
    if !allowed {
        return Err("The AI endpoint must start with https:// (localhost is allowed for testing).".into());
    }
    if settings.model.trim().is_empty() {
        return Err("Add a model name in Settings.".into());
    }
    Ok(())
}

fn error_from_response(code: u16, body: &str) -> String {
    let parsed = serde_json::from_str::<Value>(body).ok();
    let message = parsed
        .as_ref()
        .and_then(|v| {
            v.get("error")
                .and_then(|e| e.get("message"))
                .and_then(Value::as_str)
                .or_else(|| v.get("message").and_then(Value::as_str))
                .or_else(|| v.get("error").and_then(Value::as_str))
        })
        .unwrap_or("")
        .trim()
        .to_string();
    match code {
        400 => {
            if message.is_empty() {
                "The AI endpoint rejected the request (400).".into()
            } else {
                format!("The AI endpoint rejected the request: {message}")
            }
        }
        401 => "The AI endpoint rejected the API key (401). Check the key in Settings.".into(),
        403 => {
            if message.is_empty() {
                "The AI endpoint refused this request (403). Check your OpenCode plan, billing and workspace settings.".into()
            } else {
                format!("The AI endpoint refused this request (403): {message}")
            }
        }
        404 => "The AI endpoint or model was not found (404). Check the base URL and model name in Settings.".into(),
        429 => "The AI endpoint is rate limited right now (429). Try again in a moment.".into(),
        402 => "The AI endpoint says this account is out of credit (402). Image models bill to your OpenCode balance and are not included in a Go subscription.".into(),
        _ if !message.is_empty() => format!("AI request failed ({code}): {message}"),
        _ => format!("AI request failed with status {code}."),
    }
}

fn send_chat(
    settings: &VoiceAiSettings,
    session_id: &str,
    messages: Value,
    max_tokens: u32,
    temperature: f32,
) -> Result<String, String> {
    send_chat_with_timeout(settings, session_id, messages, max_tokens, temperature, 35)
}

fn send_chat_with_timeout(
    settings: &VoiceAiSettings,
    session_id: &str,
    messages: Value,
    max_tokens: u32,
    temperature: f32,
    timeout_secs: u64,
) -> Result<String, String> {
    validate_settings(settings)?;
    let url = format!("{}/chat/completions", settings.base_url.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(timeout_secs))
        .user_agent(&format!("Scripto/{}", env!("CARGO_PKG_VERSION")))
        .build();

    let mut body = json!({
        "model": settings.model.trim(),
        "messages": messages,
        "temperature": temperature,
        "max_tokens": max_tokens,
        "stream": false,
    });
    if let Some(obj) = body.as_object_mut() {
        // Low reasoning effort keeps short formatting calls fast and cheap.
        obj.insert("reasoning_effort".into(), json!("low"));
    }

    let mut response = agent
        .post(&url)
        .set("Authorization", &format!("Bearer {}", settings.api_key.trim()))
        .set("Content-Type", "application/json")
        .set("x-opencode-session", session_id)
        .send_json(body.clone());

    // Some OpenAI-compatible gateways don't know `reasoning_effort`; retry once
    // without it if that field was the problem.
    response = match response {
        Err(ureq::Error::Status(400, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            let lowered = text.to_lowercase();
            if lowered.contains("reasoning_effort")
                || lowered.contains("unknown field")
                || lowered.contains("unsupported")
            {
                if let Some(obj) = body.as_object_mut() {
                    obj.remove("reasoning_effort");
                }
                agent
                    .post(&url)
                    .set("Authorization", &format!("Bearer {}", settings.api_key.trim()))
                    .set("Content-Type", "application/json")
                    .set("x-opencode-session", session_id)
                    .send_json(body)
            } else {
                return Err(error_from_response(400, &text));
            }
        }
        other => other,
    };

    let value: Value = match response {
        Ok(resp) => resp
            .into_json::<Value>()
            .map_err(|e| format!("The AI endpoint returned an unreadable response: {e}"))?,
        Err(ureq::Error::Status(code, resp)) => {
            let text = resp.into_string().unwrap_or_default();
            return Err(error_from_response(code, &text));
        }
        Err(ureq::Error::Transport(err)) => {
            return Err(format!("Could not reach the AI endpoint: {err}"));
        }
    };

    let choice = value
        .get("choices")
        .and_then(|c| c.get(0))
        .ok_or_else(|| "The AI endpoint returned no choices.".to_string())?;
    let message = choice.get("message");
    let content = message
        .and_then(|m| m.get("content"))
        .and_then(Value::as_str)
        .unwrap_or("")
        .trim()
        .to_string();

    if content.is_empty() {
        let finish = choice
            .get("finish_reason")
            .and_then(Value::as_str)
            .unwrap_or("");
        if finish == "length" {
            return Err("The AI response ran out of room before answering.".into());
        }
        return Err("The AI endpoint returned an empty answer.".into());
    }
    Ok(content)
}

pub fn classify(
    settings: &AppSettings,
    transcript: &str,
    context: &AiContext,
) -> Result<AiReply, String> {
    let recent: Vec<Value> = context
        .recent_blocks
        .iter()
        .rev()
        .take(MAX_RECENT_BLOCKS)
        .collect::<Vec<_>>()
        .into_iter()
        .rev()
        .map(|b| {
            json!({
                "type": b.kind,
                "text": truncate_chars(&b.text, MAX_BLOCK_CHARS),
            })
        })
        .collect();

    let user_payload = json!({
        "pendingCue": context.pending_cue,
        "recentBlocks": recent,
        "transcript": transcript,
    });

    let system = r#"You are Scripto's dictation formatter. The writer speaks screenplay ideas in plain, messy language. Convert what they said into clean, correctly typed screenplay blocks. You are a formatter, not a co-writer: never invent new plot events or lines of dialogue, but you SHOULD restructure the spoken words into proper screenplay grammar.

Return ONLY one JSON object, no markdown and no commentary:
{"blocks":[{"type":"<type>","text":"<text>"}],"pendingCue":<boolean>}

Allowed types: scene_heading, action, character, dialogue, parenthetical, transition, shot, general.

Rules:
1. Stay faithful. Remove filler words ("um", "uh", "okay so"), stumbles and false starts, and fix obvious speech-recognition slips. Keep the writer's names, meaning, idioms and wording as close to what was said as possible. Do not add new story events.
2. Freeform storytelling is the main job. When the writer describes a scene in natural language, turn it into scene headings, action and dialogue:
   - A description of inside/outside plus a place ("on an exterior shot of a HDB building", "we're inside a car at night") becomes ONE scene_heading in the standard form "EXT. HDB BUILDING - DAY" or "INT. CAR - NIGHT". Use DAY when no time is stated. If the place arrives in the next broken sentence, combine it into the heading rather than writing a separate action line for the place.
   - Visual description ("two characters are walking on the... playground") becomes action in present tense, third person, merging broken fragments into complete sentences ("Two characters walk across the playground.").
   - Reported speech ("one of the characters called Jane and she says to Mary, what's the day like today?") becomes a character cue with the SPEAKER's name (JANE, never the listener MARY) and a dialogue block containing only the spoken words ("What's the day like today?"). If the listener matters, add one short action beat using only names and actions already spoken ("Jane turns to Mary.").
   - Several beats in one breath become several blocks in the order spoken.
3. Explicit spoken commands set the type and their command words are not part of the text: "scene heading, ...", "action, ...", "character, ...", "dialogue, ...", "parenthetical, ...", "transition, ...", "shot, ...", "general, ...".
4. Direct speech such as "Mara says softly, you came" becomes character cue MARA, parenthetical (softly), dialogue "You came." Remove the speaker label, the listener ("to Mary") and surrounding quotation marks. Reported speech without a direct quote ("Mara says she is coming") stays action.
5. A bare character name ("Mara", "Daniel Tan") is a character cue with pendingCue=true. Character cues are uppercase. Remove any "(CONT'D)" suffix.
6. If pendingCue is true at the start of the transcript, the line is dialogue for that open cue unless the transcript itself starts a new scene heading, transition, shot, new character cue or explicit command. A parenthetical after a cue keeps pendingCue=true; dialogue clears it.
7. Camera phrases like "close on her face" or "wide shot of the harbour" become a shot block in uppercase.
8. "new paragraph" or "new line" separates action paragraphs.
9. Formatting details: scene headings, character cues, transitions and shots are uppercase; transitions end with ":" when they end in TO (CUT TO:, SMASH CUT TO:, DISSOLVE TO:) and with "." for FADE IN:, FADE OUT., FADE TO BLACK.; parentheticals include parentheses; action and dialogue are normal sentence case; spoken questions get a question mark even if speech recognition wrote a full stop.
10. If something is genuinely ambiguous, prefer action, except when it is a setting or speech description covered by rule 2 or 6.

Examples:
Transcript: "Okay so we open on an exterior shot of a school at night. Two kids are running across the yard and one of them called Sam says to the other, wait up."
Output: {"blocks":[{"type":"scene_heading","text":"EXT. SCHOOL - NIGHT"},{"type":"action","text":"Two kids run across the yard."},{"type":"character","text":"SAM"},{"type":"dialogue","text":"Wait up."}],"pendingCue":false}

Transcript: "Interior coffee shop night, rain drums on the awning. Mara says softly, you came."
Output: {"blocks":[{"type":"scene_heading","text":"INT. COFFEE SHOP - NIGHT"},{"type":"action","text":"Rain drums on the awning."},{"type":"character","text":"MARA"},{"type":"parenthetical","text":"(softly)"},{"type":"dialogue","text":"You came."}],"pendingCue":false}"#;

    let messages = json!([
        { "role": "system", "content": system },
        { "role": "user", "content": user_payload.to_string() }
    ]);

    let content = send_chat(&settings.voice_ai, &settings.session_id, messages, 1600, 0.1)?;
    Ok(AiReply {
        content,
        model: settings.voice_ai.model.clone(),
    })
}

pub fn test_connection(settings: &VoiceAiSettings, session_id: &str) -> Result<String, String> {
    let messages = json!([
        {
            "role": "system",
            "content": "You are checking an API connection for Scripto. Reply with exactly: ready"
        },
        { "role": "user", "content": "Reply with the single word: ready" }
    ]);
    send_chat(settings, session_id, messages, 24, 0.0)
}

/* ------------------------------------------------------------------ */
/* Shot lists                                                          */
/* ------------------------------------------------------------------ */

const SHOT_LIST_SYSTEM: &str = r#"You are Scripto's shot list planner. Read the screenplay excerpt and plan how to shoot it as a practical shot list for a director and camera crew.

Return ONLY one JSON object, no markdown and no commentary:
{"shots":[{"scene":1,"shotType":"Close-up","angle":"Eye level","movement":"Static","lens":"85mm","equipment":"Tripod","cast":"MAYA","description":"...","notes":"...","prompt":"..."}]}

Rules:
1. Cover the scenes in the excerpt, in order. "scene" is the number from the [SCENE n] markers. Never invent scene numbers.
2. Break each scene into the shots a director would actually plan: usually an establishing or master shot first, then coverage (singles, over-the-shoulders, close-ups on key lines and reactions) and inserts for important props or actions. Use 2-7 shots per scene depending on length and dramatic weight; short beats may need only one. Do not pad.
3. description: present tense, what the camera actually sees in this shot - subject, action and framing. Concrete and visual; no dialogue quotes.
4. shotType: a standard size or setup (Establishing shot, Wide shot, Full shot, Medium shot, Medium close-up, Close-up, Extreme close-up, Over-the-shoulder, Two-shot, Point of view, Insert, Tracking shot, Aerial shot).
5. angle: Eye level, High angle, Low angle, Dutch angle, Overhead or Profile. movement: Static, Push in, Pull out, Pan, Tilt, Tracking, Handheld, Crane or Drone. Use short standard terms.
6. lens and equipment: practical suggestions such as "35mm", "Tripod", "Handheld", "Gimbal", "Slider" or "Drone". Use "" when there is no clear preference.
7. cast: named characters visible in the shot, comma separated, only names that appear in the script. Use "" when nobody is visible.
8. notes: one brief production note only when it helps (lighting, sound, props, continuity, safety, VFX); otherwise "".
9. prompt: a vivid text-to-image prompt for a single concept frame of this shot. Describe framing, subject, wardrobe, setting details and light from the script; carry the look of the film. Do not name actors, directors, films or brands. Do not ask for text, captions, logos or watermarks. 30-60 words, written as a standalone prompt.
10. Stay faithful to the script: no new characters, locations or plot events. When the request says this is part X of Y, cover only the scenes in the excerpt given.

Example excerpt:
[SCENE 4]
INT. KITCHEN - NIGHT
Synopsis: Mara confronts Daniel about the letter.
Rain streams down the window. DANIEL folds the letter in half.
DANIEL: You should have told me.

Example output:
{"shots":[{"scene":4,"shotType":"Wide shot","angle":"Eye level","movement":"Static","lens":"24mm","equipment":"Tripod","cast":"DANIEL","description":"Daniel stands alone at the kitchen counter, a folded letter in his hands, rain streaking the dark window behind him.","notes":"Practical lamp as key; rain on glass for texture.","prompt":"Cinematic film still of a weathered man in his sixties standing at a kitchen counter, holding a folded letter, rain streaking the dark window behind him, warm practical lamp against cool blue night, wide framing, 24mm lens, photorealistic, shallow depth of field, widescreen composition, no text."}]}"#;

/// Turn one excerpt of the script (one or more scenes) into shot-list JSON.
pub fn shot_list(
    settings: &AppSettings,
    title: &str,
    logline: &str,
    script: &str,
    part: u32,
    parts: u32,
) -> Result<AiReply, String> {
    if script.trim().is_empty() {
        return Err("There is no script text to plan shots from yet.".into());
    }
    let user_payload = json!({
        "title": title.trim(),
        "logline": logline.trim(),
        "part": part.max(1),
        "parts": parts.max(1),
        "script": script,
    });
    let messages = json!([
        { "role": "system", "content": SHOT_LIST_SYSTEM },
        { "role": "user", "content": user_payload.to_string() }
    ]);
    // Longer than a single dictation line: a whole scene group of shots can take a while.
    let content = send_chat_with_timeout(&settings.voice_ai, &settings.session_id, messages, 6000, 0.35, 120)?;
    Ok(AiReply {
        content,
        model: settings.voice_ai.model.clone(),
    })
}

/* ------------------------------------------------------------------ */
/* Concept visuals                                                     */
/* ------------------------------------------------------------------ */

fn sniff_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A]) {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        "image/webp"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "image/gif"
    } else {
        "application/octet-stream"
    }
}

fn validate_image_settings(api_key: &str, image: &ImageAiSettings) -> Result<(), String> {
    if api_key.trim().is_empty() {
        return Err("Add your OpenCode Go API key in Settings first.".into());
    }
    let base = image.base_url.trim();
    let allowed = base.starts_with("https://")
        || base.starts_with("http://localhost")
        || base.starts_with("http://127.0.0.1");
    if !allowed {
        return Err("The image endpoint must start with https:// (localhost is allowed for testing).".into());
    }
    if image.model.trim().is_empty() {
        return Err("Add an image model in Settings.".into());
    }
    Ok(())
}

fn image_request_body(image: &ImageAiSettings, prompt: &str) -> Value {
    let mut body = json!({
        "model": image.model.trim(),
        "prompt": prompt,
        "n": 1,
        "quality": "medium",
    });
    if let Some(obj) = body.as_object_mut() {
        let size = image.size.trim();
        if !size.is_empty() {
            obj.insert("size".into(), json!(size));
        }
    }
    body
}

fn layer_image_request_body(image: &ImageAiSettings, prompt: &str, transparent: bool) -> Value {
    let mut body = image_request_body(image, prompt);
    if transparent {
        if let Some(obj) = body.as_object_mut() {
            // Cutouts are square so trimming does not clip the subject; ask for
            // a transparent PNG when the endpoint supports it.
            obj.insert("size".into(), json!("1024x1024"));
            obj.insert("background".into(), json!("transparent"));
            obj.insert("output_format".into(), json!("png"));
        }
    }
    body
}

/// POST an Images request, retrying without optional fields (`quality`,
/// `background`, `output_format`) that an OpenAI-compatible gateway rejects.
fn post_image_request(
    agent: &ureq::Agent,
    url: &str,
    api_key: &str,
    session_id: &str,
    mut body: Value,
) -> Result<Value, String> {
    for _ in 0..4 {
        let response = agent
            .post(url)
            .set("Authorization", &format!("Bearer {}", api_key.trim()))
            .set("Content-Type", "application/json")
            .set("x-opencode-session", session_id)
            .send_json(body.clone());
        match response {
            Ok(resp) => {
                return resp
                    .into_json::<Value>()
                    .map_err(|e| format!("The image endpoint returned an unreadable response: {e}"));
            }
            Err(ureq::Error::Status(400, resp)) => {
                let text = resp.into_string().unwrap_or_default();
                let lowered = text.to_lowercase();
                let mut changed = false;
                if let Some(obj) = body.as_object_mut() {
                    if lowered.contains("quality") && obj.remove("quality").is_some() {
                        changed = true;
                    }
                    let optional_layer_fields = lowered.contains("background")
                        || lowered.contains("output_format")
                        || lowered.contains("transparent");
                    let generic_field_error = lowered.contains("unknown field")
                        || lowered.contains("unsupported")
                        || lowered.contains("extra")
                        || lowered.contains("not allowed");
                    if optional_layer_fields || generic_field_error {
                        for key in ["background", "output_format"] {
                            if obj.remove(key).is_some() {
                                changed = true;
                            }
                        }
                    }
                }
                if !changed {
                    return Err(error_from_response(400, &text));
                }
            }
            Err(ureq::Error::Status(code, resp)) => {
                let text = resp.into_string().unwrap_or_default();
                return Err(error_from_response(code, &text));
            }
            Err(ureq::Error::Transport(err)) => {
                return Err(format!("Could not reach the image endpoint: {err}"));
            }
        }
    }
    Err("The image endpoint rejected the request even after removing optional fields.".into())
}

fn image_reply_from_value(model: &str, value: Value) -> Result<ImageReply, String> {
    let item = value
        .get("data")
        .and_then(|data| data.get(0))
        .ok_or_else(|| "The image endpoint returned no image.".to_string())?;
    let revised_prompt = item
        .get("revised_prompt")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    let (bytes, mime) = if let Some(b64) = item
        .get("b64_json")
        .and_then(Value::as_str)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        let clean: String = b64.chars().filter(|c| !c.is_whitespace()).collect();
        let bytes = base64::engine::general_purpose::STANDARD
            .decode(clean.as_bytes())
            .map_err(|e| format!("The image endpoint returned invalid image data: {e}"))?;
        let mime = sniff_image_mime(&bytes);
        (bytes, mime)
    } else if let Some(link) = item
        .get("url")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    {
        let fetched = ureq::AgentBuilder::new()
            .timeout_connect(Duration::from_secs(10))
            .timeout(Duration::from_secs(90))
            .user_agent(&format!("Scripto/{}", env!("CARGO_PKG_VERSION")))
            .build()
            .get(link)
            .call()
            .map_err(|e| format!("Could not download the generated image: {e}"))?;
        let mut bytes = Vec::new();
        fetched
            .into_reader()
            .take(25 * 1024 * 1024)
            .read_to_end(&mut bytes)
            .map_err(|e| format!("Could not read the generated image: {e}"))?;
        let mime = sniff_image_mime(&bytes);
        (bytes, mime)
    } else {
        return Err("The image endpoint returned no image data.".into());
    };

    if bytes.is_empty() {
        return Err("The image endpoint returned an empty image.".into());
    }
    if mime == "application/octet-stream" {
        return Err("The image endpoint returned an unsupported image format.".into());
    }
    let encoded = base64::engine::general_purpose::STANDARD.encode(&bytes);
    Ok(ImageReply {
        data_url: format!("data:{mime};base64,{encoded}"),
        model: model.trim().to_string(),
        revised_prompt,
    })
}

fn request_image(settings: &AppSettings, body: Value) -> Result<ImageReply, String> {
    let image = &settings.image_ai;
    validate_image_settings(&settings.voice_ai.api_key, image)?;
    let url = format!("{}/images/generations", image.base_url.trim().trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(10))
        .timeout(Duration::from_secs(180))
        .user_agent(&format!("Scripto/{}", env!("CARGO_PKG_VERSION")))
        .build();
    let value = post_image_request(
        &agent,
        &url,
        &settings.voice_ai.api_key,
        &settings.session_id,
        body,
    )?;
    image_reply_from_value(&image.model, value)
}

/// Generate one flat concept visual through an OpenAI-compatible Images endpoint.
/// The API key is the one saved for AI assist; the image endpoint, model and
/// size come from the Concept visuals settings.
pub fn generate_image(settings: &AppSettings, prompt: &str) -> Result<ImageReply, String> {
    let prompt = prompt.trim();
    if prompt.is_empty() {
        return Err("Write a concept prompt first.".into());
    }
    let body = image_request_body(&settings.image_ai, prompt);
    request_image(settings, body)
}

/// Generate one layer image: an opaque environment plate when `transparent`
/// is false, or a transparent cutout request (square, PNG) when true.
pub fn generate_layer_image(
    settings: &AppSettings,
    prompt: &str,
    transparent: bool,
) -> Result<ImageReply, String> {
    let prompt = prompt.trim();
    if prompt.is_empty() {
        return Err("Write a prompt for this layer first.".into());
    }
    let body = layer_image_request_body(&settings.image_ai, prompt, transparent);
    request_image(settings, body)
}

/* ------------------------------------------------------------------ */
/* Layer planning                                                      */
/* ------------------------------------------------------------------ */

const LAYER_PLAN_SYSTEM: &str = r#"You are Scripto's concept-art layer planner. Plan a layered reference frame for ONE shot so a director can drag the people and objects around in post.

Return ONLY one JSON object, no markdown and no commentary:
{"background":"...","layers":[{"name":"Daniel","kind":"person","prompt":"...","x":14,"y":22,"width":22}]}

Rules:
1. background: a text-to-image prompt for the empty environment plate. Describe the same location, framing, time of day, light, colour palette and mood as the shot, with all movable people and main objects removed. No people. 30-60 words.
2. layers: 1 to 4 movable subjects that belong in this shot. Start with the named cast (kind "person"), then important objects actually implied by the shot (kind "object": a letter, a car, an umbrella, a door, a boat). Never invent new characters or things. If the frame genuinely has nothing movable, return "layers":[].
3. Each layer prompt describes ONLY that isolated subject: full subject visible with space around it, centred, complete appearance (wardrobe, age, what they hold or do, facing direction), matching the environment's lighting and film style. End with: isolated cutout on a transparent background, no scenery, no ground, no shadows, no other people, no text. 30-60 words.
4. x, y and width are percentages of the 16:9 frame. x and y are the top-left of the layer's bounding box; width is how wide the layer is on screen. A standing person at width 22 is usually about 70-80% of the frame tall (layer height in frame percent is roughly 3 to 3.5 times its width); a square object's height is about 1.8 times its width. Keep y plus the estimated height under 96, and spread subjects left, centre and right where they would naturally stand. Use a larger width for closer subjects and a smaller one for distant figures.
5. Respond with raw JSON only, no markdown."#;

/// Ask the chat model to split the shot into an empty background plate and
/// movable foreground layers. Returns the raw JSON answer for the frontend.
pub fn layer_plan(
    settings: &AppSettings,
    prompt: &str,
    description: &str,
    cast: &str,
    scene: &str,
) -> Result<AiReply, String> {
    let payload = json!({
        "scene": scene.trim(),
        "cast": cast.trim(),
        "description": description.trim(),
        "prompt": prompt.trim(),
    });
    let messages = json!([
        { "role": "system", "content": LAYER_PLAN_SYSTEM },
        { "role": "user", "content": payload.to_string() }
    ]);
    let content = send_chat_with_timeout(&settings.voice_ai, &settings.session_id, messages, 1400, 0.4, 60)?;
    Ok(AiReply {
        content,
        model: settings.voice_ai.model.clone(),
    })
}

/* ------------------------------------------------------------------ */
/* Producer sheet                                                      */
/* ------------------------------------------------------------------ */

const PRODUCER_SHEET_SYSTEM: &str = r#"You are Scripto's producer breakdown assistant. Read the screenplay excerpt and list everything the production needs for filming.

Return ONLY one JSON object, no markdown and no commentary:
{"items":[{"category":"props","name":"Mooring rope","scenes":[1],"notes":"Daniel coils it on the pier; one hero rope."}]}

Allowed categories: cast, locations, props, wardrobe, makeup, vehicles, animals, extras, stunts, vfx, sound.

Rules:
1. Only list what the excerpt implies or shows. Never invent requirements, characters, props or effects.
2. "scenes" is an array of scene numbers from the [SCENE n] markers where the item is needed. Never invent scene numbers.
3. cast: every named speaking character in the excerpt. Keep the name as written (usually uppercase). Notes: one short casting note only if the excerpt describes age, look or special ability; otherwise "".
4. locations: each distinct setting once, name the place (e.g. HARBOUR TERMINAL), and note the INT/EXT and time of day or any special need.
5. props: physical objects handled, featured or needed for action; name short (1-5 words), notes how it is used or quantity.
6. wardrobe: specific costume pieces, uniforms or changes that matter; skip generic clothing.
7. makeup: specific special makeup, dirt, blood, ageing or hair needs; skip generic "natural look".
8. vehicles: cars, boats, bikes and other vehicles that appear or are needed.
9. animals: any animals that appear or are needed.
10. extras: groups of background people, e.g. "Ferry passengers", with a rough count in notes.
11. stunts: stunts, fights, falls, water or weapon work; include safety notes.
12. vfx: effects shots, green screen, set extensions or special effects.
13. sound: practical playback, music on set or special sound needs.
14. Merge duplicate items inside the excerpt. Omit empty categories. Keep notes under 18 words and names under 6 words.
15. Stay faithful to the script; do not add filmmaking gear unless the action needs it.

Example excerpt:
[SCENE 1]
EXT. HARBOUR TERMINAL - NIGHT
Rain needles the empty pier. DANIEL (60s), oilskin slick with weather, coils a mooring rope. A ferry engine idles below.

Example output:
{"items":[{"category":"cast","name":"DANIEL","scenes":[1],"notes":"Male, 60s; weathered, practical."},{"category":"locations","name":"HARBOUR TERMINAL","scenes":[1],"notes":"EXT · NIGHT; rain and wet pier, ferry practical."},{"category":"props","name":"Mooring rope","scenes":[1],"notes":"Daniel coils it; one hero rope."},{"category":"wardrobe","name":"Oilskin coat","scenes":[1],"notes":"Weather-slick raincoat for Daniel."},{"category":"vehicles","name":"Ferry","scenes":[1],"notes":"Engine idling below the pier; background vessel."}]}"#;

/// List cast, locations, props and other production needs for one excerpt.
pub fn producer_sheet(
    settings: &AppSettings,
    title: &str,
    logline: &str,
    script: &str,
    part: u32,
    parts: u32,
) -> Result<AiReply, String> {
    if script.trim().is_empty() {
        return Err("There is no script text to break down yet.".into());
    }
    let user_payload = json!({
        "title": title.trim(),
        "logline": logline.trim(),
        "part": part.max(1),
        "parts": parts.max(1),
        "script": script,
    });
    let messages = json!([
        { "role": "system", "content": PRODUCER_SHEET_SYSTEM },
        { "role": "user", "content": user_payload.to_string() }
    ]);
    let content = send_chat_with_timeout(&settings.voice_ai, &settings.session_id, messages, 3500, 0.25, 90)?;
    Ok(AiReply {
        content,
        model: settings.voice_ai.model.clone(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::{Read, Write};
    use std::net::{TcpListener, TcpStream};

    fn read_http_request(stream: &mut TcpStream) -> String {
        let mut buf = Vec::new();
        let mut chunk = [0u8; 4096];
        loop {
            let n = stream.read(&mut chunk).unwrap();
            if n == 0 {
                break;
            }
            buf.extend_from_slice(&chunk[..n]);
            if let Some(pos) = buf.windows(4).position(|w| w == b"\r\n\r\n") {
                let headers = String::from_utf8_lossy(&buf[..pos]).to_lowercase();
                let length = headers
                    .lines()
                    .find_map(|line| line.strip_prefix("content-length:"))
                    .and_then(|value| value.trim().parse::<usize>().ok())
                    .unwrap_or(0);
                while buf.len() < pos + 4 + length {
                    let n = stream.read(&mut chunk).unwrap();
                    if n == 0 {
                        break;
                    }
                    buf.extend_from_slice(&chunk[..n]);
                }
                break;
            }
        }
        String::from_utf8_lossy(&buf).into_owned()
    }

    fn spawn_mock(responses: Vec<(&'static str, String)>) -> (String, std::thread::JoinHandle<Vec<String>>) {
        let listener = TcpListener::bind("127.0.0.1:0").unwrap();
        let address = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let mut requests = Vec::new();
            for (status, body) in responses {
                let (mut stream, _) = listener.accept().unwrap();
                requests.push(read_http_request(&mut stream));
                let response = format!(
                    "HTTP/1.1 {status}\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}",
                    body.len()
                );
                stream.write_all(response.as_bytes()).unwrap();
                stream.flush().unwrap();
            }
            requests
        });
        (format!("http://{address}"), handle)
    }

    #[test]
    fn sniffs_common_image_signatures() {
        assert_eq!(sniff_image_mime(&[0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 0]), "image/png");
        assert_eq!(sniff_image_mime(&[0xFF, 0xD8, 0xFF, 0xE0]), "image/jpeg");
        assert_eq!(sniff_image_mime(b"RIFF1234WEBPVP8 "), "image/webp");
        assert_eq!(sniff_image_mime(b"GIF89a..."), "image/gif");
        assert_eq!(sniff_image_mime(b"not an image"), "application/octet-stream");
    }

    #[test]
    fn builds_image_request_without_empty_size() {
        let mut image = ImageAiSettings::default();
        let body = image_request_body(&image, "A red lighthouse");
        assert_eq!(body["model"], "gpt-image-2.5-sunburst");
        assert_eq!(body["prompt"], "A red lighthouse");
        assert_eq!(body["size"], "1536x1024");
        assert_eq!(body["n"], 1);
        assert_eq!(body["quality"], "medium");

        image.size = "  ".into();
        let body = image_request_body(&image, "A red lighthouse");
        assert!(body.get("size").is_none());
    }

    #[test]
    fn image_settings_need_a_key_and_safe_endpoint() {
        let mut settings = AppSettings::default();
        assert!(settings.image_ai.base_url.starts_with("https://"));
        assert!(validate_image_settings(&settings.voice_ai.api_key, &settings.image_ai).is_err());

        settings.voice_ai.api_key = "oc_sk_test".into();
        assert!(validate_image_settings(&settings.voice_ai.api_key, &settings.image_ai).is_ok());

        settings.image_ai.base_url = "http://example.com/v1".into();
        assert!(validate_image_settings(&settings.voice_ai.api_key, &settings.image_ai).is_err());
        settings.image_ai.base_url = "http://localhost:11434/v1".into();
        assert!(validate_image_settings(&settings.voice_ai.api_key, &settings.image_ai).is_ok());
    }

    #[test]
    fn shot_list_sends_the_script_and_returns_the_model_content() {
        let answer = json!({
            "choices": [{ "message": { "content": "{\"shots\":[{\"scene\":1,\"description\":\"A wide harbour.\"}]}" } }]
        })
        .to_string();
        let (base, server) = spawn_mock(vec![("200 OK", answer)]);
        let mut settings = AppSettings::default();
        settings.voice_ai.api_key = "test-key".into();
        settings.voice_ai.base_url = format!("{base}/go/openai/v1");
        settings.session_id = "ses_test".into();

        let reply = shot_list(&settings, "The Last Ferry", "A logline", "[SCENE 1]\nEXT. HARBOUR - NIGHT\nRain.", 1, 1).unwrap();
        assert!(reply.content.contains("A wide harbour."));
        assert_eq!(reply.model, "deepseek-v4.1-flash");

        let requests = server.join().unwrap();
        let request = &requests[0];
        let lowered = request.to_lowercase();
        assert!(request.starts_with("POST /go/openai/v1/chat/completions "));
        assert!(lowered.contains("authorization: bearer test-key"));
        assert!(lowered.contains("x-opencode-session: ses_test"));
        assert!(request.contains("[SCENE 1]"));
        assert!(request.contains("EXT. HARBOUR - NIGHT"));
        assert!(request.contains("Rain."));
        assert!(request.contains("The Last Ferry"));
    }

    #[test]
    fn shot_list_validates_before_calling_out() {
        let settings = AppSettings::default();
        let err = shot_list(&settings, "Title", "", "[SCENE 1]\nAction.", 1, 1).unwrap_err();
        assert!(err.contains("API key"));
        let mut with_key = AppSettings::default();
        with_key.voice_ai.api_key = "test-key".into();
        let err = shot_list(&with_key, "Title", "", "   ", 1, 1).unwrap_err();
        assert!(err.contains("no script text"));
    }

    #[test]
    fn generate_image_decodes_base64_and_retries_without_quality() {
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 1, 2, 3]);
        let ok = json!({ "data": [{ "b64_json": png, "revised_prompt": "A painted lighthouse" }] }).to_string();
        let refused = json!({ "error": { "message": "unknown field quality" } }).to_string();
        let (base, server) = spawn_mock(vec![("400 Bad Request", refused), ("200 OK", ok)]);
        let mut settings = AppSettings::default();
        settings.voice_ai.api_key = "test-key".into();
        settings.image_ai.base_url = format!("{base}/openai/v1");
        settings.session_id = "ses_test".into();

        let reply = generate_image(&settings, "A red lighthouse").unwrap();
        assert_eq!(reply.data_url, format!("data:image/png;base64,{png}"));
        assert_eq!(reply.model, "gpt-image-2.5-sunburst");
        assert_eq!(reply.revised_prompt.as_deref(), Some("A painted lighthouse"));

        let requests = server.join().unwrap();
        assert!(requests[0].starts_with("POST /openai/v1/images/generations "));
        assert!(requests[0].contains("\"quality\":\"medium\""));
        assert!(requests[0].contains("\"size\":\"1536x1024\""));
        assert!(!requests[1].contains("\"quality\""));
        assert!(requests[1].contains("\"prompt\":\"A red lighthouse\""));
        assert!(requests[1].to_lowercase().contains("authorization: bearer test-key"));
    }

    #[test]
    fn generate_image_requires_a_key_and_prompt() {
        let mut settings = AppSettings::default();
        assert!(generate_image(&settings, "A frame").unwrap_err().contains("API key"));
        settings.voice_ai.api_key = "test-key".into();
        assert!(generate_image(&settings, "  ").unwrap_err().contains("prompt"));
    }

    fn ai_settings_for(base: &str) -> AppSettings {
        let mut settings = AppSettings::default();
        settings.voice_ai.api_key = "test-key".into();
        settings.voice_ai.base_url = format!("{base}/go/openai/v1");
        settings.image_ai.base_url = format!("{base}/openai/v1");
        settings.session_id = "ses_test".into();
        settings
    }

    #[test]
    fn layer_plan_sends_the_shot_details_and_returns_json_content() {
        let answer = json!({
            "choices": [{ "message": { "content": "{\"background\":\"Empty harbour\",\"layers\":[]}" } }]
        })
        .to_string();
        let (base, server) = spawn_mock(vec![("200 OK", answer)]);
        let settings = ai_settings_for(&base);
        let reply = layer_plan(&settings, "A wide harbour", "Daniel coils a rope", "DANIEL", "EXT. HARBOUR - NIGHT").unwrap();
        assert!(reply.content.contains("Empty harbour"));
        let requests = server.join().unwrap();
        let lowered = requests[0].to_lowercase();
        assert!(requests[0].starts_with("POST /go/openai/v1/chat/completions "));
        assert!(lowered.contains("authorization: bearer test-key"));
        assert!(requests[0].contains("Daniel coils a rope"));
        assert!(requests[0].contains("EXT. HARBOUR - NIGHT"));
        assert!(requests[0].contains("DANIEL"));
    }

    #[test]
    fn layer_image_requests_a_transparent_png_and_degrades_gracefully() {
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G', 0x0D, 0x0A, 0x1A, 0x0A, 9]);
        let ok = json!({ "data": [{ "b64_json": png }] }).to_string();
        let refused = json!({ "error": { "message": "unsupported parameter: background" } }).to_string();
        let (base, server) = spawn_mock(vec![("400 Bad Request", refused), ("200 OK", ok)]);
        let settings = ai_settings_for(&base);

        let reply = generate_layer_image(&settings, "An isolated cutout of Daniel", true).unwrap();
        assert!(reply.data_url.starts_with("data:image/png;base64,"));

        let requests = server.join().unwrap();
        assert!(requests[0].starts_with("POST /openai/v1/images/generations "));
        assert!(requests[0].contains("\"background\":\"transparent\""));
        assert!(requests[0].contains("\"output_format\":\"png\""));
        assert!(requests[0].contains("\"size\":\"1024x1024\""));
        assert!(!requests[1].contains("\"background\""));
        assert!(!requests[1].contains("\"output_format\""));
        assert!(requests[1].contains("\"size\":\"1024x1024\""));
    }

    #[test]
    fn producer_sheet_sends_the_excerpt_and_returns_the_model_content() {
        let answer = json!({
            "choices": [{ "message": { "content": "{\"items\":[{\"category\":\"props\",\"name\":\"Mooring rope\",\"scenes\":[1]}]}" } }]
        })
        .to_string();
        let (base, server) = spawn_mock(vec![("200 OK", answer)]);
        let settings = ai_settings_for(&base);
        let reply = producer_sheet(&settings, "The Last Ferry", "A logline", "[SCENE 1]\nA mooring rope coils.", 1, 1).unwrap();
        assert!(reply.content.contains("Mooring rope"));
        let requests = server.join().unwrap();
        assert!(requests[0].starts_with("POST /go/openai/v1/chat/completions "));
        assert!(requests[0].contains("mooring rope coils"));
        assert!(requests[0].contains("producer"));
    }

}
