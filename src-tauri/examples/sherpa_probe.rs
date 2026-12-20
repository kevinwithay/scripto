use sherpa_onnx::{OnlineRecognizer, OnlineRecognizerConfig, Wave};

fn main() -> Result<(), Box<dyn std::error::Error>> {
    let dir = std::env::args().nth(1).unwrap_or_else(|| "/tmp/zipformer20m".into());
    let wav = std::env::args().nth(2).unwrap_or_else(|| format!("{dir}/test_wavs/0.wav"));
    let mut config = OnlineRecognizerConfig::default();
    config.model_config.transducer.encoder = Some(format!("{dir}/encoder-epoch-99-avg-1.int8.onnx"));
    config.model_config.transducer.decoder = Some(format!("{dir}/decoder-epoch-99-avg-1.onnx"));
    config.model_config.transducer.joiner = Some(format!("{dir}/joiner-epoch-99-avg-1.int8.onnx"));
    config.model_config.tokens = Some(format!("{dir}/tokens.txt"));
    config.model_config.provider = Some("cpu".into());
    config.model_config.num_threads = 2;
    config.enable_endpoint = true;
    config.rule1_min_trailing_silence = std::env::var("R1").ok().and_then(|v| v.parse().ok()).unwrap_or(2.4);
    config.rule2_min_trailing_silence = std::env::var("R2").ok().and_then(|v| v.parse().ok()).unwrap_or(1.2);
    config.rule3_min_utterance_length = 20.0;
    config.decoding_method = Some("greedy_search".into());
    let recognizer = OnlineRecognizer::create(&config).expect("create recognizer");
    let wave = Wave::read(&wav).ok_or("failed to read wav")?;
    println!("wav: {} Hz, {} samples ({:.2}s)", wave.sample_rate(), wave.samples().len(), wave.samples().len() as f32 / wave.sample_rate() as f32);
    let stream = recognizer.create_stream();
    // feed in 0.1s chunks to emulate live audio
    let chunk = (wave.sample_rate() as usize) / 10;
    let mut segments = 0;
    for part in wave.samples().chunks(chunk) {
        stream.accept_waveform(wave.sample_rate(), part);
        while recognizer.is_ready(&stream) {
            recognizer.decode(&stream);
        }
        while recognizer.is_ready(&stream) { recognizer.decode(&stream); }
        if recognizer.is_endpoint(&stream) {
            if let Some(r) = recognizer.get_result(&stream) {
                println!("ENDPOINT: {}", r.text);
            }
            recognizer.reset(&stream);
            segments += 1;
        }
    }
    stream.input_finished();
    while recognizer.is_ready(&stream) { recognizer.decode(&stream); }
    if let Some(r) = recognizer.get_result(&stream) { println!("FINAL: {}", r.text); }
    println!("segments: {segments}");
    Ok(())
}
