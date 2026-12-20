//! On-device voice dictation.
//!
//! Audio capture uses `cpal`; speech recognition runs locally through
//! `sherpa-onnx`. Two engine families are supported:
//!
//! * **Kroko ASR Community English** — a streaming Zipformer that emits live
//!   partial words and commits a line after a short pause.
//! * **Whisper English (Base / Small)** — OpenAI Whisper models quantised to
//!   int8, decoded phrase by phrase after voice-activity segmentation.
//!
//! Everything runs on-device: raw audio never leaves the machine. Partial and
//! finalized transcripts are emitted to the frontend as Tauri events, where
//! they are formatted into screenplay blocks.

use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, RecvTimeoutError, SyncSender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::SampleFormat;
use serde::Serialize;
use sha2::{Digest, Sha256};
use sherpa_onnx::{
    LinearResampler, OfflineRecognizer, OfflineRecognizerConfig, OnlineRecognizer,
    OnlineRecognizerConfig, OnlineStream, VadModelConfig, VoiceActivityDetector,
};
use tauri::{AppHandle, Emitter, Manager};

pub const KROKO_ENGINE: &str = "kroko-en";
pub const WHISPER_BASE_ENGINE: &str = "whisper-base-en";
pub const WHISPER_SMALL_ENGINE: &str = "whisper-small-en";
pub const DEFAULT_ENGINE: &str = KROKO_ENGINE;

const ACTIVE_ENGINE_FILE: &str = "active-engine.txt";
const TARGET_SAMPLE_RATE: u32 = 16000;
const CHUNK_SAMPLES: usize = 1600; // 0.1 s at 16 kHz

struct ModelFile {
    name: &'static str,
    size: u64,
    sha256: &'static str,
}

const KROKO_FILES: &[ModelFile] = &[
    ModelFile {
        name: "encoder.onnx",
        size: 70_092_599,
        sha256: "d4881c57449d581e0770fd53fa66c2fdc6cd167d92ece7c715e603defc96d9d4",
    },
    ModelFile {
        name: "decoder.onnx",
        size: 617_488,
        sha256: "455ba38466fce8d5a57e7db68a323b684079ca4d9e1dd93a740d9b2429aae3b1",
    },
    ModelFile {
        name: "joiner.onnx",
        size: 336_817,
        sha256: "d406f616736350e2a7df3e39398b78eb2fc1a2ca6973a19d3853fa3227e25b52",
    },
    ModelFile {
        name: "tokens.txt",
        size: 6_310,
        sha256: "396dbeb5f4858875690716084f54e90d339679d0ba3e6b5b584f3d7589254d2d",
    },
];

const WHISPER_BASE_FILES: &[ModelFile] = &[
    ModelFile {
        name: "whisper-base-en-encoder.int8.onnx",
        size: 29_120_534,
        sha256: "ef6b936f4c9b1d90a3b68634b60c4ed8576b26172b33c2535ec0e933c9edb823",
    },
    ModelFile {
        name: "whisper-base-en-decoder.int8.onnx",
        size: 130_669_978,
        sha256: "f7162ad6db2dbef16cfaeaa7f945b9d7dd9c1b8d472f6aca82f2273d185e4d41",
    },
    ModelFile {
        name: "whisper-base-en-tokens.txt",
        size: 835_554,
        sha256: "306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930",
    },
    ModelFile {
        name: "silero_vad.onnx",
        size: 643_854,
        sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
    },
];

const WHISPER_SMALL_FILES: &[ModelFile] = &[
    ModelFile {
        name: "whisper-small-en-encoder.int8.onnx",
        size: 112_442_483,
        sha256: "8bdac288f369aa94ee2194059238c465ed82ea9d47ee8fa4a8c0a891873e462f",
    },
    ModelFile {
        name: "whisper-small-en-decoder.int8.onnx",
        size: 262_223_042,
        sha256: "710ccf890e10f3faa15f51ec346081a2723c9f3adb6e4da81c6573a5a6f877fb",
    },
    ModelFile {
        name: "whisper-small-en-tokens.txt",
        size: 835_554,
        sha256: "306cd27f03c1a714eca7108e03d66b7dc042abe8c258b44c199a7ed9838dd930",
    },
    ModelFile {
        name: "silero_vad.onnx",
        size: 643_854,
        sha256: "9e2449e1087496d8d4caba907f23e0bd3f78d91fa552479bb9c23ac09cbb1fd6",
    },
];

#[derive(Clone, Copy, PartialEq, Eq)]
enum EngineKind {
    OnlineZipformer,
    OfflineWhisper,
}

struct EngineSpec {
    id: &'static str,
    dir_name: &'static str,
    base_url: &'static str,
    version: &'static str,
    kind: EngineKind,
    files: &'static [ModelFile],
}

const ENGINES: &[EngineSpec] = &[
    EngineSpec {
        id: KROKO_ENGINE,
        dir_name: "kroko-en",
        base_url: "https://github.com/kevinwithay/scripto/releases/download/voice-model-v1",
        version: "voice-model-v1",
        kind: EngineKind::OnlineZipformer,
        files: KROKO_FILES,
    },
    EngineSpec {
        id: WHISPER_BASE_ENGINE,
        dir_name: "whisper-base-en",
        base_url: "https://github.com/kevinwithay/scripto/releases/download/voice-model-v2",
        version: "voice-model-v2",
        kind: EngineKind::OfflineWhisper,
        files: WHISPER_BASE_FILES,
    },
    EngineSpec {
        id: WHISPER_SMALL_ENGINE,
        dir_name: "whisper-small-en",
        base_url: "https://github.com/kevinwithay/scripto/releases/download/voice-model-v2",
        version: "voice-model-v2",
        kind: EngineKind::OfflineWhisper,
        files: WHISPER_SMALL_FILES,
    },
];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceEngineStatus {
    pub id: String,
    pub installed: bool,
    pub size_bytes: u64,
    pub version: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub model_installed: bool,
    pub model_dir: String,
    pub active: bool,
    pub supported: bool,
    pub model_version: String,
    pub engine: String,
    pub engines: Vec<VoiceEngineStatus>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct VoiceStateEvent {
    state: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    message: Option<String>,
}

#[derive(Clone, Serialize)]
struct VoiceTextEvent {
    text: String,
}

#[derive(Clone, Serialize)]
struct VoiceLevelEvent {
    level: f32,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct DownloadProgress {
    file: String,
    downloaded: u64,
    total: u64,
    percent: f32,
    stage: &'static str,
}

/* ------------------------------------------------------------------ */
/* Session state                                                       */
/* ------------------------------------------------------------------ */

enum VoiceCommand {
    Finish,
    Cancel,
}

struct VoiceSession {
    stop_tx: mpsc::Sender<VoiceCommand>,
    active: Arc<AtomicBool>,
    join: Option<thread::JoinHandle<()>>,
}

static SESSION: Mutex<Option<VoiceSession>> = Mutex::new(None);

/* ------------------------------------------------------------------ */
/* Engine selection and model files                                    */
/* ------------------------------------------------------------------ */

fn models_root(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not locate the app data folder: {e}"))?;
    Ok(root.join("models"))
}

fn engine_spec(id: &str) -> Option<&'static EngineSpec> {
    ENGINES.iter().find(|spec| spec.id == id)
}

fn engine_dir(root: &Path, spec: &EngineSpec) -> PathBuf {
    root.join(spec.dir_name)
}

fn engine_installed(root: &Path, spec: &EngineSpec) -> bool {
    let dir = engine_dir(root, spec);
    spec.files.iter().all(|file| {
        fs::metadata(dir.join(file.name))
            .map(|meta| meta.is_file() && meta.len() == file.size)
            .unwrap_or(false)
    })
}

fn engine_size(spec: &EngineSpec) -> u64 {
    spec.files.iter().map(|file| file.size).sum()
}

fn read_selected_id(root: &Path) -> Option<String> {
    fs::read_to_string(root.join(ACTIVE_ENGINE_FILE))
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn write_selected_id(root: &Path, id: &str) -> Result<(), String> {
    fs::create_dir_all(root).map_err(|e| format!("Could not create the model folder: {e}"))?;
    fs::write(root.join(ACTIVE_ENGINE_FILE), id)
        .map_err(|e| format!("Could not save the speech model choice: {e}"))
}

/// The engine that dictation will use: the saved choice when it is installed,
/// otherwise the first installed engine, otherwise the default (Kroko).
fn resolve_engine(app: &AppHandle) -> &'static EngineSpec {
    let root = match models_root(app) {
        Ok(root) => root,
        Err(_) => return &ENGINES[0],
    };
    if let Some(id) = read_selected_id(&root) {
        if let Some(spec) = engine_spec(&id) {
            if engine_installed(&root, spec) {
                return spec;
            }
        }
    }
    ENGINES
        .iter()
        .find(|spec| engine_installed(&root, spec))
        .unwrap_or(&ENGINES[0])
}

fn session_active() -> bool {
    let guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    guard
        .as_ref()
        .map(|session| session.active.load(Ordering::SeqCst))
        .unwrap_or(false)
}

pub fn status(app: &AppHandle) -> VoiceStatus {
    let root = models_root(app).unwrap_or_default();
    let selected = resolve_engine(app);
    let active = session_active();
    let engines = ENGINES
        .iter()
        .map(|spec| VoiceEngineStatus {
            id: spec.id.to_string(),
            installed: engine_installed(&root, spec),
            size_bytes: engine_size(spec),
            version: spec.version.to_string(),
        })
        .collect();
    VoiceStatus {
        model_installed: engine_installed(&root, selected),
        model_dir: engine_dir(&root, selected).to_string_lossy().to_string(),
        active,
        supported: true,
        model_version: selected.version.to_string(),
        engine: selected.id.to_string(),
        engines,
    }
}

pub fn set_engine(app: &AppHandle, engine: &str) -> Result<VoiceStatus, String> {
    let spec = engine_spec(engine).ok_or_else(|| "Unknown speech model.".to_string())?;
    if session_active() {
        return Err("Finish dictating before switching speech models.".into());
    }
    let root = models_root(app)?;
    if !engine_installed(&root, spec) {
        return Err("Download this speech model before selecting it.".into());
    }
    write_selected_id(&root, spec.id)?;
    Ok(status(app))
}

fn emit_state(app: &AppHandle, state: &'static str, message: Option<String>) {
    let _ = app.emit("voice://state", VoiceStateEvent { state, message });
}

fn emit_partial(app: &AppHandle, text: &str) {
    let _ = app.emit(
        "voice://partial",
        VoiceTextEvent {
            text: text.to_string(),
        },
    );
}

fn emit_final(app: &AppHandle, text: &str) {
    let _ = app.emit(
        "voice://final",
        VoiceTextEvent {
            text: text.to_string(),
        },
    );
}

fn emit_level(app: &AppHandle, level: f32) {
    let _ = app.emit("voice://level", VoiceLevelEvent { level });
}

/* ------------------------------------------------------------------ */
/* Downloading a model                                                 */
/* ------------------------------------------------------------------ */

fn download_file(
    app: &AppHandle,
    spec: &EngineSpec,
    file: &ModelFile,
    dest: &Path,
    done_before: u64,
    grand_total: u64,
) -> Result<(), String> {
    let url = format!("{}/{}", spec.base_url, file.name);
    let response = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout(Duration::from_secs(600))
        .user_agent(&format!("Scripto/{}", env!("CARGO_PKG_VERSION")))
        .build()
        .get(&url)
        .call()
        .map_err(|e| format!("Could not download {}: {e}", file.name))?;

    let mut reader = response.into_reader();
    let part = dest.with_extension("part");
    let _ = fs::remove_file(&part);
    let mut output = fs::File::create(&part)
        .map_err(|e| format!("Could not create {}: {e}", part.display()))?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 64 * 1024];
    let mut received: u64 = 0;
    let mut last_emit = Instant::now() - Duration::from_secs(1);
    let mut last_percent = -1.0f32;

    loop {
        let n = reader
            .read(&mut buffer)
            .map_err(|e| format!("Download of {} was interrupted: {e}", file.name))?;
        if n == 0 {
            break;
        }
        hasher.update(&buffer[..n]);
        output
            .write_all(&buffer[..n])
            .map_err(|e| format!("Could not save {}: {e}", file.name))?;
        received += n as u64;
        if last_emit.elapsed() >= Duration::from_millis(120) {
            let percent = ((done_before + received) as f32 / grand_total as f32) * 100.0;
            if percent - last_percent >= 0.4 || received >= file.size {
                let _ = app.emit(
                    "voice://download",
                    DownloadProgress {
                        file: file.name.to_string(),
                        downloaded: done_before + received,
                        total: grand_total,
                        percent: percent.min(100.0),
                        stage: "downloading",
                    },
                );
                last_percent = percent;
                last_emit = Instant::now();
            }
        }
    }
    output
        .flush()
        .map_err(|e| format!("Could not finish saving {}: {e}", file.name))?;
    drop(output);

    if received != file.size {
        let _ = fs::remove_file(&part);
        return Err(format!(
            "{} was incomplete ({} of {} bytes). Please try again.",
            file.name, received, file.size
        ));
    }
    let digest = hasher.finalize();
    let hex_digest: String = digest.iter().map(|b| format!("{b:02x}")).collect();
    if hex_digest != file.sha256 {
        let _ = fs::remove_file(&part);
        return Err(format!(
            "{} failed its integrity check. Please download it again.",
            file.name
        ));
    }
    fs::rename(&part, dest).map_err(|e| format!("Could not install {}: {e}", file.name))?;
    Ok(())
}

pub fn download_blocking(app: &AppHandle, engine: Option<String>) -> Result<(), String> {
    let spec = match engine.as_deref() {
        Some(id) => engine_spec(id).ok_or_else(|| "Unknown speech model.".to_string())?,
        None => engine_spec(DEFAULT_ENGINE).ok_or_else(|| "Unknown speech model.".to_string())?,
    };
    let root = models_root(app)?;
    let dir = engine_dir(&root, spec);
    let grand_total: u64 = engine_size(spec);

    if engine_installed(&root, spec) {
        write_selected_id(&root, spec.id)?;
        let _ = app.emit(
            "voice://download",
            DownloadProgress {
                file: String::new(),
                downloaded: grand_total,
                total: grand_total,
                percent: 100.0,
                stage: "done",
            },
        );
        return Ok(());
    }
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the model folder: {e}"))?;

    let mut done = 0u64;
    let _ = app.emit(
        "voice://download",
        DownloadProgress {
            file: spec.files[0].name.to_string(),
            downloaded: 0,
            total: grand_total,
            percent: 0.0,
            stage: "downloading",
        },
    );

    for file in spec.files {
        let dest = dir.join(file.name);
        if fs::metadata(&dest).map(|m| m.len() == file.size).unwrap_or(false) {
            done += file.size;
            continue;
        }
        download_file(app, spec, file, &dest, done, grand_total)?;
        done += file.size;
    }

    let manifest = serde_json::json!({
        "version": spec.version,
        "engine": spec.id,
        "files": spec.files.iter().map(|f| f.name).collect::<Vec<_>>(),
    });
    let _ = fs::write(
        dir.join("manifest.json"),
        serde_json::to_string_pretty(&manifest).unwrap_or_default(),
    );
    // A freshly downloaded engine becomes the one dictation uses.
    write_selected_id(&root, spec.id)?;
    let _ = app.emit(
        "voice://download",
        DownloadProgress {
            file: String::new(),
            downloaded: grand_total,
            total: grand_total,
            percent: 100.0,
            stage: "done",
        },
    );
    Ok(())
}

/* ------------------------------------------------------------------ */
/* Audio capture                                                       */
/* ------------------------------------------------------------------ */

fn build_input_stream(
    device: &cpal::Device,
    stream_config: &cpal::StreamConfig,
    format: SampleFormat,
    channels: usize,
    tx: SyncSender<Vec<f32>>,
) -> Result<cpal::Stream, String> {
    macro_rules! build_stream {
        ($ty:ty, $convert:expr) => {{
            let tx = tx.clone();
            let err_fn = |err| eprintln!("Scripto microphone error: {err}");
            device
                .build_input_stream(
                    stream_config.clone(),
                    move |data: &[$ty], _: &cpal::InputCallbackInfo| {
                        if data.is_empty() {
                            return;
                        }
                        let frames = data.chunks(channels);
                        let mut mono = Vec::with_capacity(data.len() / channels.max(1));
                        for frame in frames {
                            let sum: f32 = frame.iter().map(|&s| ($convert)(s)).sum();
                            mono.push(sum / channels as f32);
                        }
                        // If the consumer is briefly busy, drop this block instead of
                        // blocking the real-time audio thread.
                        let _ = tx.try_send(mono);
                    },
                    err_fn,
                    None,
                )
                .map_err(|e| format!("Could not open the microphone: {e}"))
        }};
    }

    match format {
        SampleFormat::F32 => build_stream!(f32, |s: f32| s),
        SampleFormat::F64 => build_stream!(f64, |s: f64| s as f32),
        SampleFormat::I16 => build_stream!(i16, |s: i16| s as f32 / 32768.0),
        SampleFormat::U16 => build_stream!(u16, |s: u16| (s as f32 - 32768.0) / 32768.0),
        SampleFormat::I32 => build_stream!(i32, |s: i32| s as f32 / 2_147_483_648.0),
        SampleFormat::U32 => build_stream!(u32, |s: u32| (s as f32 - 2_147_483_648.0) / 2_147_483_648.0),
        SampleFormat::I8 => build_stream!(i8, |s: i8| s as f32 / 128.0),
        SampleFormat::U8 => build_stream!(u8, |s: u8| (s as f32 - 128.0) / 128.0),
        other => Err(format!("This microphone uses an unsupported audio format ({other:?}).")),
    }
}

struct MicCapture {
    stream: cpal::Stream,
    rx: mpsc::Receiver<Vec<f32>>,
    resampler: Option<LinearResampler>,
}

fn open_microphone() -> Result<MicCapture, String> {
    let host = cpal::default_host();
    let device = host
        .default_input_device()
        .ok_or_else(|| "No microphone was found. Check that one is connected and allowed in System Settings.".to_string())?;
    let supported = device
        .default_input_config()
        .map_err(|e| format!("Could not read the microphone settings: {e}"))?;
    let sample_format = supported.sample_format();
    let stream_config = supported.config();
    let sample_rate = stream_config.sample_rate;
    let channels = (stream_config.channels as usize).max(1);

    let (audio_tx, audio_rx) = mpsc::sync_channel::<Vec<f32>>(48);
    let stream = build_input_stream(&device, &stream_config, sample_format, channels, audio_tx)?;
    stream
        .play()
        .map_err(|e| format!("Could not start listening: {e}"))?;

    let resampler = if sample_rate != TARGET_SAMPLE_RATE {
        Some(
            LinearResampler::create(sample_rate as i32, TARGET_SAMPLE_RATE as i32)
                .ok_or_else(|| "Could not prepare the microphone audio for transcription.".to_string())?,
        )
    } else {
        None
    };

    Ok(MicCapture {
        stream,
        rx: audio_rx,
        resampler,
    })
}

fn push_audio_chunk(
    resampler: &Option<LinearResampler>,
    mono: &[f32],
    pcm_16k: &mut Vec<f32>,
) {
    if let Some(resampler) = resampler {
        pcm_16k.extend(resampler.resample(mono, false));
    } else {
        pcm_16k.extend_from_slice(mono);
    }
}

/* ------------------------------------------------------------------ */
/* Online recognition (Kroko Zipformer)                                */
/* ------------------------------------------------------------------ */

fn process_chunk(
    app: &AppHandle,
    recognizer: &OnlineRecognizer,
    stream: &OnlineStream,
    chunk: &[f32],
    last_partial: &mut String,
    last_partial_emit: &mut Instant,
) {
    stream.accept_waveform(TARGET_SAMPLE_RATE as i32, chunk);
    while recognizer.is_ready(stream) {
        recognizer.decode(stream);
    }

    let result_text = recognizer
        .get_result(stream)
        .map(|r| r.text.trim().to_string())
        .unwrap_or_default();

    if recognizer.is_endpoint(stream) {
        if !result_text.is_empty() {
            emit_final(app, &result_text);
        }
        recognizer.reset(stream);
        last_partial.clear();
        emit_partial(app, "");
        return;
    }

    if result_text != *last_partial && last_partial_emit.elapsed() >= Duration::from_millis(45) {
        *last_partial = result_text.clone();
        *last_partial_emit = Instant::now();
        if !result_text.is_empty() {
            emit_partial(app, &result_text);
        }
    }
}

fn run_online_session(
    app: &AppHandle,
    dir: &Path,
    control_rx: mpsc::Receiver<VoiceCommand>,
) -> Result<(), String> {
    emit_state(app, "loading", None);

    let path = |name: &str| dir.join(name).to_string_lossy().to_string();
    let mut config = OnlineRecognizerConfig::default();
    config.model_config.transducer.encoder = Some(path("encoder.onnx"));
    config.model_config.transducer.decoder = Some(path("decoder.onnx"));
    config.model_config.transducer.joiner = Some(path("joiner.onnx"));
    config.model_config.tokens = Some(path("tokens.txt"));
    config.model_config.provider = Some("cpu".into());
    config.model_config.num_threads = 2;
    config.model_config.debug = false;
    config.enable_endpoint = true;
    config.decoding_method = Some("greedy_search".into());
    // Commit an utterance after a short pause. 0.6 s / 1.2 s felt responsive in
    // testing while still giving the model enough trailing audio to finish the
    // last word.
    config.rule1_min_trailing_silence = 1.2;
    config.rule2_min_trailing_silence = 0.6;
    config.rule3_min_utterance_length = 18.0;

    let recognizer = OnlineRecognizer::create(&config).ok_or_else(|| {
        "The speech model could not be loaded. Try downloading it again in Settings.".to_string()
    })?;
    let stream = recognizer.create_stream();

    let MicCapture {
        stream: input_stream,
        rx: audio_rx,
        resampler,
    } = open_microphone()?;

    emit_state(app, "listening", None);

    let mut pcm_16k: Vec<f32> = Vec::with_capacity(CHUNK_SAMPLES * 4);
    let finalize_on_stop: bool;
    let mut last_partial = String::new();
    let mut last_partial_emit = Instant::now() - Duration::from_secs(1);
    let mut last_level_emit = Instant::now() - Duration::from_secs(1);

    loop {
        // Control commands take priority so Done / Discard feel instant.
        match control_rx.try_recv() {
            Ok(VoiceCommand::Cancel) => {
                finalize_on_stop = false;
                break;
            }
            Ok(VoiceCommand::Finish) => {
                finalize_on_stop = true;
                break;
            }
            Err(TryRecvError::Empty) => {}
            Err(TryRecvError::Disconnected) => {
                finalize_on_stop = false;
                break;
            }
        }

        match audio_rx.recv_timeout(Duration::from_millis(30)) {
            Ok(mono) => {
                // Rough loudness for the waveform in the voice dock.
                if !mono.is_empty() {
                    let rms = (mono.iter().map(|s| s * s).sum::<f32>() / mono.len() as f32).sqrt();
                    let level = (rms * 9.0).clamp(0.0, 1.0);
                    if last_level_emit.elapsed() >= Duration::from_millis(70) {
                        emit_level(app, level);
                        last_level_emit = Instant::now();
                    }
                }

                push_audio_chunk(&resampler, &mono, &mut pcm_16k);

                let mut offset = 0usize;
                while pcm_16k.len() - offset >= CHUNK_SAMPLES {
                    process_chunk(
                        app,
                        &recognizer,
                        &stream,
                        &pcm_16k[offset..offset + CHUNK_SAMPLES],
                        &mut last_partial,
                        &mut last_partial_emit,
                    );
                    offset += CHUNK_SAMPLES;
                }
                if offset > 0 {
                    pcm_16k.drain(..offset);
                }
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                // The capture stream ended (for example the device was unplugged).
                finalize_on_stop = true;
                break;
            }
        }
    }

    // Stop the microphone before running the tail through the model.
    drop(input_stream);
    emit_level(app, 0.0);

    if finalize_on_stop {
        // Flush any audio that was still queued when Done was pressed so the
        // last few words are never clipped.
        while let Ok(mono) = audio_rx.try_recv() {
            push_audio_chunk(&resampler, &mono, &mut pcm_16k);
        }
        for chunk in pcm_16k.chunks(CHUNK_SAMPLES) {
            process_chunk(
                app,
                &recognizer,
                &stream,
                chunk,
                &mut last_partial,
                &mut last_partial_emit,
            );
        }

        // Let the last word land and trigger the endpoint rule: feed ~1.8 s of
        // silence in real chunks so the streaming feature extractor sees it.
        let silence = vec![0.0f32; CHUNK_SAMPLES];
        for _ in 0..18 {
            process_chunk(
                app,
                &recognizer,
                &stream,
                &silence,
                &mut last_partial,
                &mut last_partial_emit,
            );
        }

        stream.input_finished();
        while recognizer.is_ready(&stream) {
            recognizer.decode(&stream);
        }
        let leftover = recognizer
            .get_result(&stream)
            .map(|r| r.text.trim().to_string())
            .unwrap_or_default();
        if !leftover.is_empty() {
            emit_final(app, &leftover);
            recognizer.reset(&stream);
        }
        emit_partial(app, "");
    }

    Ok(())
}

/* ------------------------------------------------------------------ */
/* Offline Whisper recognition                                         */
/* ------------------------------------------------------------------ */

const VAD_WINDOW: usize = 512; // Silero VAD window at 16 kHz (~32 ms)
const VAD_MIN_SEGMENT_SAMPLES: usize = TARGET_SAMPLE_RATE as usize / 5; // 0.2 s

fn drain_vad_segments(vad: &VoiceActivityDetector, decode_tx: &mpsc::Sender<Vec<f32>>) {
    while !vad.is_empty() {
        let samples = match vad.front() {
            Some(segment) => {
                let data = segment.samples().to_vec();
                drop(segment);
                data
            }
            None => break,
        };
        vad.pop();
        if samples.len() >= VAD_MIN_SEGMENT_SAMPLES {
            let _ = decode_tx.send(samples);
        }
    }
}

/// Feed 16 kHz audio to Silero VAD in its 512-sample windows and forward any
/// completed speech segments to the Whisper decoder thread.
fn feed_vad(
    vad: &VoiceActivityDetector,
    pending: &mut Vec<f32>,
    samples: &[f32],
    decode_tx: &mpsc::Sender<Vec<f32>>,
) {
    pending.extend_from_slice(samples);
    let mut offset = 0usize;
    while pending.len() - offset >= VAD_WINDOW {
        vad.accept_waveform(&pending[offset..offset + VAD_WINDOW]);
        offset += VAD_WINDOW;
        drain_vad_segments(vad, decode_tx);
    }
    if offset > 0 {
        pending.drain(..offset);
    }
}

/// Drop Whisper's non-speech annotations such as `[BLANK_AUDIO]` or `(music)`.
fn cleanup_whisper_text(raw: &str) -> String {
    let mut text = raw.trim().to_string();
    const TAGS: &[&str] = &[
        "music",
        "applause",
        "laughter",
        "laughs",
        "silence",
        "blank_audio",
        "blank audio",
        "inaudible",
        "noise",
        "coughing",
        "coughs",
        "sighs",
        "groans",
        "clapping",
        "cheering",
        "background noise",
        "footsteps",
    ];
    loop {
        let mut changed = false;
        for (open, close) in [('[', ']'), ('(', ')')] {
            if let Some(start) = text.find(open) {
                if let Some(rel_end) = text[start + 1..].find(close) {
                    let end = start + 1 + rel_end;
                    let inner = text[start + 1..end].trim().to_ascii_lowercase();
                    let known = TAGS
                        .iter()
                        .any(|tag| inner == *tag || inner.starts_with(&format!("{tag} ")) || inner.starts_with(&format!("{tag},")));
                    if open == '[' || known {
                        text.replace_range(start..=end, " ");
                        changed = true;
                        break;
                    }
                }
            }
        }
        if !changed {
            break;
        }
    }
    let cleaned = text.split_whitespace().collect::<Vec<_>>().join(" ");
    if cleaned.chars().any(|c| c.is_alphanumeric()) {
        cleaned
    } else {
        String::new()
    }
}

fn run_whisper_session(
    app: &AppHandle,
    spec: &'static EngineSpec,
    dir: &Path,
    control_rx: mpsc::Receiver<VoiceCommand>,
) -> Result<(), String> {
    emit_state(app, "loading", None);

    let path = |index: usize| dir.join(spec.files[index].name).to_string_lossy().to_string();
    let threads = thread::available_parallelism()
        .map(|n| n.get().clamp(2, 4) as i32)
        .unwrap_or(2);
    let mut config = OfflineRecognizerConfig::default();
    config.model_config.whisper.encoder = Some(path(0));
    config.model_config.whisper.decoder = Some(path(1));
    config.model_config.whisper.language = Some("en".into());
    config.model_config.whisper.task = Some("transcribe".into());
    config.model_config.tokens = Some(path(2));
    config.model_config.provider = Some("cpu".into());
    config.model_config.num_threads = threads;
    config.model_config.debug = false;

    let recognizer = OfflineRecognizer::create(&config).ok_or_else(|| {
        "The speech model could not be loaded. Try downloading it again in Settings.".to_string()
    })?;

    // Silero VAD handles segmentation so Whisper gets whole spoken phrases
    // even in a noisy room, and pauses of ~0.7 s close a phrase.
    let mut vad_config = VadModelConfig::default();
    vad_config.silero_vad.model = Some(path(3));
    vad_config.silero_vad.threshold = 0.5;
    vad_config.silero_vad.min_silence_duration = 0.7;
    vad_config.silero_vad.min_speech_duration = 0.2;
    vad_config.silero_vad.window_size = VAD_WINDOW as i32;
    vad_config.silero_vad.max_speech_duration = 24.0;
    vad_config.sample_rate = TARGET_SAMPLE_RATE as i32;
    vad_config.num_threads = 1;
    vad_config.provider = Some("cpu".into());
    vad_config.debug = false;
    let vad = VoiceActivityDetector::create(&vad_config, 30.0).ok_or_else(|| {
        "The voice activity model could not be loaded. Try downloading the speech model again."
            .to_string()
    })?;

    let MicCapture {
        stream: input_stream,
        rx: audio_rx,
        resampler,
    } = open_microphone()?;

    // Decoding runs on its own thread so capture (and the level meter) keep
    // running while Whisper works through the previous phrase.
    let (decode_tx, decode_rx) = mpsc::channel::<Vec<f32>>();
    let decoder_app = app.clone();
    let decoder_join = thread::Builder::new()
        .name("scripto-whisper".into())
        .spawn(move || {
            while let Ok(samples) = decode_rx.recv() {
                let stream = recognizer.create_stream();
                stream.accept_waveform(TARGET_SAMPLE_RATE as i32, &samples);
                recognizer.decode(&stream);
                let text = stream
                    .get_result()
                    .map(|r| cleanup_whisper_text(&r.text))
                    .unwrap_or_default();
                if !text.is_empty() {
                    emit_final(&decoder_app, &text);
                }
            }
        })
        .map_err(|e| format!("Could not start the speech recognizer: {e}"))?;

    emit_state(app, "listening", None);

    let mut pcm_16k: Vec<f32> = Vec::with_capacity(VAD_WINDOW * 4);
    let finalize_on_stop: bool;
    let mut last_level_emit = Instant::now() - Duration::from_secs(1);

    loop {
        match control_rx.try_recv() {
            Ok(VoiceCommand::Cancel) => {
                finalize_on_stop = false;
                break;
            }
            Ok(VoiceCommand::Finish) => {
                finalize_on_stop = true;
                break;
            }
            Err(TryRecvError::Empty) => {}
            Err(TryRecvError::Disconnected) => {
                finalize_on_stop = false;
                break;
            }
        }

        match audio_rx.recv_timeout(Duration::from_millis(30)) {
            Ok(mono) => {
                if !mono.is_empty() {
                    let rms = (mono.iter().map(|s| s * s).sum::<f32>() / mono.len() as f32).sqrt();
                    let level = (rms * 9.0).clamp(0.0, 1.0);
                    if last_level_emit.elapsed() >= Duration::from_millis(70) {
                        emit_level(app, level);
                        last_level_emit = Instant::now();
                    }
                }

                let mut converted = Vec::new();
                push_audio_chunk(&resampler, &mono, &mut converted);
                feed_vad(&vad, &mut pcm_16k, &converted, &decode_tx);
            }
            Err(RecvTimeoutError::Timeout) => {}
            Err(RecvTimeoutError::Disconnected) => {
                finalize_on_stop = true;
                break;
            }
        }
    }

    drop(input_stream);
    emit_level(app, 0.0);

    if finalize_on_stop {
        while let Ok(mono) = audio_rx.try_recv() {
            let mut converted = Vec::new();
            push_audio_chunk(&resampler, &mono, &mut converted);
            feed_vad(&vad, &mut pcm_16k, &converted, &decode_tx);
        }
        if !pcm_16k.is_empty() {
            pcm_16k.resize(VAD_WINDOW, 0.0);
            vad.accept_waveform(&pcm_16k);
        }
        vad.flush();
        drain_vad_segments(&vad, &decode_tx);
    }
    drop(decode_tx);
    if decoder_join.join().is_err() {
        return Err("The speech recognizer stopped unexpectedly.".into());
    }
    emit_partial(app, "");
    Ok(())
}

fn run_session(
    app: &AppHandle,
    spec: &'static EngineSpec,
    dir: &Path,
    control_rx: mpsc::Receiver<VoiceCommand>,
) -> Result<(), String> {
    match spec.kind {
        EngineKind::OnlineZipformer => run_online_session(app, dir, control_rx),
        EngineKind::OfflineWhisper => run_whisper_session(app, spec, dir, control_rx),
    }
}

fn worker(
    app: AppHandle,
    spec: &'static EngineSpec,
    dir: PathBuf,
    control_rx: mpsc::Receiver<VoiceCommand>,
    active: Arc<AtomicBool>,
) {
    let result = run_session(&app, spec, &dir, control_rx);
    match result {
        Ok(()) => emit_state(&app, "stopped", None),
        Err(message) => {
            emit_level(&app, 0.0);
            emit_partial(&app, "");
            emit_state(&app, "error", Some(message));
        }
    }
    active.store(false, Ordering::SeqCst);
}

/* ------------------------------------------------------------------ */
/* Commands                                                            */
/* ------------------------------------------------------------------ */

pub fn start(app: &AppHandle) -> Result<(), String> {
    let spec = resolve_engine(app);
    let root = models_root(app)?;
    if !engine_installed(&root, spec) {
        return Err("The speech model is not installed yet.".into());
    }
    let dir = engine_dir(&root, spec);

    let mut guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(existing) = guard.as_ref() {
        if existing.active.load(Ordering::SeqCst) {
            return Err("Voice dictation is already running.".into());
        }
    }
    if let Some(mut old) = guard.take() {
        if let Some(join) = old.join.take() {
            let _ = join.join();
        }
    }

    let (control_tx, control_rx) = mpsc::channel::<VoiceCommand>();
    let active = Arc::new(AtomicBool::new(true));
    let worker_active = active.clone();
    let worker_app = app.clone();
    let join = thread::Builder::new()
        .name("scripto-voice".into())
        .spawn(move || worker(worker_app, spec, dir, control_rx, worker_active))
        .map_err(|e| format!("Could not start voice dictation: {e}"))?;

    *guard = Some(VoiceSession {
        stop_tx: control_tx,
        active,
        join: Some(join),
    });
    Ok(())
}

pub fn stop(finalize: bool) -> Result<(), String> {
    let guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(session) = guard.as_ref() {
        if session.active.load(Ordering::SeqCst) {
            let _ = session.stop_tx.send(if finalize {
                VoiceCommand::Finish
            } else {
                VoiceCommand::Cancel
            });
        }
    }
    Ok(())
}

pub fn shutdown() {
    let mut guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(session) = guard.take() {
        let _ = session.stop_tx.send(VoiceCommand::Cancel);
        if let Some(join) = session.join {
            let _ = join.join();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cleanup_whisper_text_drops_non_speech_tags() {
        assert_eq!(cleanup_whisper_text(" [BLANK_AUDIO] "), "");
        assert_eq!(cleanup_whisper_text("(music) Hello there. [applause]"), "Hello there.");
        assert_eq!(cleanup_whisper_text("Mara says softly, \"You came.\""), "Mara says softly, \"You came.\"");
        assert_eq!(cleanup_whisper_text(" ... "), "");
    }
}
