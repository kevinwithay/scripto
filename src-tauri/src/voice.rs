//! On-device voice dictation.
//!
//! Audio capture uses `cpal`; speech recognition uses a streaming Zipformer
//! model through `sherpa-onnx`. Everything runs locally: raw audio never leaves
//! the machine. Partial and finalized transcripts are emitted to the frontend
//! as Tauri events, where they are formatted into screenplay blocks.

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
use sherpa_onnx::{LinearResampler, OnlineRecognizer, OnlineRecognizerConfig, OnlineStream};
use tauri::{AppHandle, Emitter, Manager};

pub const MODEL_VERSION: &str = "voice-model-v1";
pub const MODEL_DIR_NAME: &str = "kroko-en";
const MODEL_BASE_URL: &str =
    "https://github.com/kevinwithay/scripto/releases/download/voice-model-v1";
const TARGET_SAMPLE_RATE: u32 = 16000;
const CHUNK_SAMPLES: usize = 1600; // 0.1 s at 16 kHz

struct ModelFile {
    name: &'static str,
    size: u64,
    sha256: &'static str,
}

const MODEL_FILES: &[ModelFile] = &[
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

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoiceStatus {
    pub model_installed: bool,
    pub model_dir: String,
    pub active: bool,
    pub supported: bool,
    pub model_version: &'static str,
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
/* Model files                                                         */
/* ------------------------------------------------------------------ */

pub fn model_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let root = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Could not locate the app data folder: {e}"))?;
    Ok(root.join("models").join(MODEL_DIR_NAME))
}

pub fn model_installed(dir: &Path) -> bool {
    MODEL_FILES.iter().all(|f| {
        fs::metadata(dir.join(f.name))
            .map(|m| m.is_file() && m.len() == f.size)
            .unwrap_or(false)
    })
}

fn model_url(name: &str) -> String {
    format!("{MODEL_BASE_URL}/{name}")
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

pub fn status(app: &AppHandle) -> VoiceStatus {
    let dir = model_dir(app).unwrap_or_default();
    let (installed, active) = {
        let guard = SESSION.lock().unwrap_or_else(|e| e.into_inner());
        let active = guard
            .as_ref()
            .map(|s| s.active.load(Ordering::SeqCst))
            .unwrap_or(false);
        (model_installed(&dir), active)
    };
    VoiceStatus {
        model_installed: installed,
        model_dir: dir.to_string_lossy().to_string(),
        active,
        supported: true,
        model_version: MODEL_VERSION,
    }
}

/* ------------------------------------------------------------------ */
/* Downloading the model                                               */
/* ------------------------------------------------------------------ */

fn download_file(app: &AppHandle, file: &ModelFile, dest: &Path, done_before: u64, grand_total: u64) -> Result<(), String> {
    let url = model_url(file.name);
    let response = ureq::AgentBuilder::new()
        .timeout_connect(Duration::from_secs(15))
        .timeout(Duration::from_secs(300))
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
            if percent - last_percent >= 0.4 || received as u64 >= file.size {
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

pub fn download_blocking(app: &AppHandle) -> Result<(), String> {
    let dir = model_dir(app)?;
    if model_installed(&dir) {
        let _ = app.emit(
            "voice://download",
            DownloadProgress {
                file: String::new(),
                downloaded: MODEL_FILES.iter().map(|f| f.size).sum(),
                total: MODEL_FILES.iter().map(|f| f.size).sum(),
                percent: 100.0,
                stage: "done",
            },
        );
        return Ok(());
    }
    fs::create_dir_all(&dir).map_err(|e| format!("Could not create the model folder: {e}"))?;

    let grand_total: u64 = MODEL_FILES.iter().map(|f| f.size).sum();
    let mut done = 0u64;
    let _ = app.emit(
        "voice://download",
        DownloadProgress {
            file: MODEL_FILES[0].name.to_string(),
            downloaded: 0,
            total: grand_total,
            percent: 0.0,
            stage: "downloading",
        },
    );

    for file in MODEL_FILES {
        let dest = dir.join(file.name);
        if fs::metadata(&dest).map(|m| m.len() == file.size).unwrap_or(false) {
            done += file.size;
            continue;
        }
        download_file(app, file, &dest, done, grand_total)?;
        done += file.size;
    }

    let manifest = serde_json::json!({
        "version": MODEL_VERSION,
        "files": MODEL_FILES.iter().map(|f| f.name).collect::<Vec<_>>(),
    });
    let _ = fs::write(
        dir.join("manifest.json"),
        serde_json::to_string_pretty(&manifest).unwrap_or_default(),
    );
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

/* ------------------------------------------------------------------ */
/* Recognition                                                         */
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

fn run_session(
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
    let input_stream = build_input_stream(&device, &stream_config, sample_format, channels, audio_tx)?;
    input_stream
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

    emit_state(app, "listening", None);

    let mut pcm_16k: Vec<f32> = Vec::with_capacity(CHUNK_SAMPLES * 4);
    let mut last_partial = String::new();
    let mut last_partial_emit = Instant::now() - Duration::from_secs(1);
    let mut last_level_emit = Instant::now() - Duration::from_secs(1);
    let mut finalize_on_stop = true;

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

                if let Some(resampler) = &resampler {
                    pcm_16k.extend(resampler.resample(&mono, false));
                } else {
                    pcm_16k.extend_from_slice(&mono);
                }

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
            if let Some(resampler) = &resampler {
                pcm_16k.extend(resampler.resample(&mono, false));
            } else {
                pcm_16k.extend_from_slice(&mono);
            }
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

fn worker(app: AppHandle, dir: PathBuf, control_rx: mpsc::Receiver<VoiceCommand>, active: Arc<AtomicBool>) {
    let result = run_session(&app, &dir, control_rx);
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
    let dir = model_dir(app)?;
    if !model_installed(&dir) {
        return Err("The speech model is not installed yet.".into());
    }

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
    let worker_dir = dir.clone();
    let join = thread::Builder::new()
        .name("scripto-voice".into())
        .spawn(move || worker(worker_app, worker_dir, control_rx, worker_active))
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
