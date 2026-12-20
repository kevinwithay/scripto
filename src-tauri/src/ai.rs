//! Optional AI assist for voice dictation.
//!
//! Speech recognition and the local dictation formatter run on-device. When
//! the writer plugs in an OpenCode Go API key, each finalized line is sent to
//! their configured OpenAI-compatible endpoint so the model can read the scene
//! context before placing action, dialogue, character cues and scene headings.
//! Audio never leaves the device.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::settings::{AppSettings, VoiceAiSettings};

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
                "The AI endpoint refused this request (403). Check your OpenCode Go subscription and workspace privacy settings.".into()
            } else {
                format!("The AI endpoint refused this request (403): {message}")
            }
        }
        404 => "The AI endpoint or model was not found (404). Check the base URL and model name in Settings.".into(),
        429 => "The AI endpoint is rate limited right now (429). Scripto will use the on-device formatter instead.".into(),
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
    validate_settings(settings)?;
    let url = format!("{}/chat/completions", settings.base_url.trim_end_matches('/'));
    let agent = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(8))
        .timeout(Duration::from_secs(35))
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
