//! Small command-line exporter used for QA and scripting:
//! `cargo run --example export_pdf -- project.json out.pdf [--no-title]`
//! It shares the exact same layout and PDF code as the app.

#[path = "../src/pdf.rs"]
mod pdf;

use std::fs;
use std::process::ExitCode;

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if args.len() < 2 {
        eprintln!("usage: export_pdf <project.json> <out.pdf> [--no-title]");
        return ExitCode::from(2);
    }
    let include_title = !args.iter().any(|a| a == "--no-title");
    let raw = match fs::read_to_string(&args[0]) {
        Ok(raw) => raw,
        Err(e) => {
            eprintln!("could not read {}: {e}", args[0]);
            return ExitCode::from(1);
        }
    };
    let project: pdf::Project = match serde_json::from_str(&raw) {
        Ok(p) => p,
        Err(e) => {
            eprintln!("could not parse project: {e}");
            return ExitCode::from(1);
        }
    };
    match pdf::render_pdf(&project, include_title) {
        Ok(pdf::RenderedPdf { bytes, missing }) => {
            let (pages, script_pages, words) = pdf::count_pages(&project, include_title).unwrap_or((0, 0, 0));
            if let Err(e) = fs::write(&args[1], &bytes) {
                eprintln!("could not write {}: {e}", args[1]);
                return ExitCode::from(1);
            }
            println!(
                "wrote {} ({} bytes, {} pages, {} script pages, {} words)",
                args[1],
                bytes.len(),
                pages,
                script_pages,
                words
            );
            if !missing.is_empty() {
                eprintln!("no font on this device for: {missing}");
            }
            ExitCode::SUCCESS
        }
        Err(e) => {
            eprintln!("could not render PDF: {e}");
            ExitCode::from(1)
        }
    }
}
